"""Strict B2 source-backed projection and locator normalization.

The seated predecessor export labels Unicode code-point offsets as bytes.  This
module admits that legacy input only when the declared unit, source revision,
line ranges, and source bytes all agree.  It emits UTF-8 byte locators and only
caller-supplied, source-supported explicit relations.  It never infers a
missing RASe class or writes a durable graph store.
"""

from __future__ import annotations

import copy
import json
import os
from collections import Counter
from pathlib import Path

from jsonschema import Draft202012Validator

from .contracts import (
    ContractError,
    assert_digest,
    assert_no_source_overlap,
    canonical_digest,
    sha256_bytes,
    sha256_file,
    validate_edge,
    validate_node,
)


class SourceProjectionError(RuntimeError):
    """A source/revision/locator/projection gate failed closed."""


EXPECTED_FIVE_CLASSES = (
    "REGISTRY_LEXICAL",
    "EXCHANGE_OCCURRENCE",
    "ASTSP_STRUCTURAL",
    "SSE_RESONANCE_HYPOTHESIS",
    "RASE_SPARK_PROPOSAL",
)


def _resolve_project_path(project_root: Path, value: str, label: str) -> Path:
    root = project_root.resolve()
    candidate = Path(value)
    resolved = candidate.resolve() if candidate.is_absolute() else (root / candidate).resolve()
    if resolved != root and root not in resolved.parents:
        raise SourceProjectionError(f"{label} escapes project root: {value}")
    return resolved


def _load_json(path: Path, label: str) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise SourceProjectionError(f"{label} is not readable strict UTF-8 JSON: {error}") from error
    if not isinstance(value, dict):
        raise SourceProjectionError(f"{label} must be a JSON object")
    return value


def _verify_file(path: Path, expected_sha256: str, label: str, expected_bytes: int | None = None) -> None:
    assert_digest(expected_sha256, f"{label}.sha256")
    if not path.is_file():
        raise SourceProjectionError(f"{label} is absent: {path}")
    observed = sha256_file(path)
    if observed != expected_sha256:
        raise SourceProjectionError(
            f"{label} digest drift: expected={expected_sha256} observed={observed}"
        )
    if expected_bytes is not None:
        observed_bytes = path.stat().st_size
        if observed_bytes != expected_bytes:
            raise SourceProjectionError(
                f"{label} byte-length drift: expected={expected_bytes} observed={observed_bytes}"
            )


def load_projection_request(
    request_path: Path,
    *,
    expected_sha256: str | None,
    project_root: Path,
) -> dict:
    """Load and validate one exact B2 request artifact."""

    request_path = request_path.resolve()
    root = project_root.resolve()
    if request_path != root and root not in request_path.parents:
        raise SourceProjectionError("projection request escapes project root")
    if expected_sha256 is not None:
        _verify_file(request_path, expected_sha256, "projection request")
    request = _load_json(request_path, "projection request")
    schema_path = Path(__file__).resolve().parents[2] / "schemas/source-backed-projection-request.v1.schema.json"
    schema = _load_json(schema_path, "projection request schema")
    errors = sorted(Draft202012Validator(schema).iter_errors(request), key=lambda item: list(item.path))
    if errors:
        details = [f"{'/'.join(map(str, error.path)) or '<root>'}: {error.message}" for error in errors]
        raise SourceProjectionError(f"projection request schema invalid: {details}")
    return request


def _line_for_start(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _line_for_exclusive_end(text: str, start: int, end: int) -> int:
    if end == start:
        return _line_for_start(text, start)
    return text.count("\n", 0, end - 1) + 1


def _codepoint_to_byte_boundaries(text: str) -> list[int]:
    boundaries = [0]
    total = 0
    for character in text:
        total += len(character.encode("utf-8"))
        boundaries.append(total)
    return boundaries


def _normalize_span(
    *,
    text: str,
    raw: bytes,
    boundaries: list[int],
    start: int,
    end: int,
    start_line: int,
    end_line: int,
    source: dict,
    legacy_content_digest: str | None = None,
) -> dict:
    if not isinstance(start, int) or not isinstance(end, int) or start < 0 or end <= start:
        raise SourceProjectionError(f"invalid non-empty Unicode code-point span: [{start}, {end})")
    if end > len(text):
        raise SourceProjectionError(f"Unicode code-point span exceeds source: [{start}, {end})")
    measured_start_line = _line_for_start(text, start)
    measured_end_line = _line_for_exclusive_end(text, start, end)
    if (start_line, end_line) != (measured_start_line, measured_end_line):
        raise SourceProjectionError(
            "source line range disagrees with declared Unicode code-point span: "
            f"declared={start_line}-{end_line} measured={measured_start_line}-{measured_end_line}"
        )
    start_byte = boundaries[start]
    end_byte = boundaries[end]
    span = raw[start_byte:end_byte]
    try:
        decoded = span.decode("utf-8")
    except UnicodeDecodeError as error:
        raise SourceProjectionError("normalized UTF-8 span is not independently decodable") from error
    if decoded != text[start:end]:
        raise SourceProjectionError("UTF-8 byte round-trip differs from Unicode source span")
    span_sha256 = sha256_bytes(span)
    normalized = {
        "locator_kind": "SOURCE",
        "revision_id": source["revision_id"],
        "relative_path": source["relative_path"],
        "offset_unit": "UTF8_BYTE",
        "start_byte": start_byte,
        "end_byte": end_byte,
        "start_line": start_line,
        "end_line": end_line,
        "content_digest": span_sha256,
        "source_span_digest": span_sha256,
        "legacy_offset_unit": "UNICODE_CODE_POINT",
        "legacy_start_offset": start,
        "legacy_end_offset": end,
    }
    if legacy_content_digest is not None:
        assert_digest(legacy_content_digest, "legacy locator content_digest")
        normalized["legacy_content_digest"] = legacy_content_digest
    return normalized


def _validate_archive_contract(request: dict, project_root: Path) -> tuple[Path, Path]:
    archive_ref = request["source_archive_contract"]
    archive_path = _resolve_project_path(project_root, archive_ref["path"], "source archive contract")
    _verify_file(archive_path, archive_ref["sha256"], "source archive contract")
    archive = _load_json(archive_path, "source archive contract")
    if archive.get("status") != "BINDING":
        raise SourceProjectionError("source archive contract is not BINDING")
    if archive.get("root_relative_path") != request["source"]["root"]:
        raise SourceProjectionError("request source root differs from binding archive contract")
    if archive.get("source_policy", {}).get("read_only") is not True:
        raise SourceProjectionError("source archive contract does not keep source read-only")
    canon_ref = request["source_canon"]
    canon_path = _resolve_project_path(project_root, canon_ref["path"], "source canon")
    _verify_file(canon_path, canon_ref["sha256"], "source canon")
    return archive_path, canon_path


def project_source_backed(request: dict, *, project_root: Path) -> dict:
    """Build an effect-free, source-backed five-class B2 projection."""

    root = project_root.resolve()
    archive_path, canon_path = _validate_archive_contract(request, root)

    source_ref = request["source"]
    source_root = _resolve_project_path(root, source_ref["root"], "source root")
    source_path = (source_root / source_ref["relative_path"]).resolve()
    if source_path != source_root and source_root not in source_path.parents:
        raise SourceProjectionError("selected source path escapes the archive root")
    _verify_file(
        source_path,
        source_ref["sha256"],
        "selected source revision",
        source_ref["bytes"],
    )
    raw = source_path.read_bytes()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        raise SourceProjectionError("selected source is not strict UTF-8") from error
    boundaries = _codepoint_to_byte_boundaries(text)
    if boundaries[-1] != len(raw):
        raise SourceProjectionError("UTF-8 boundary table does not cover exact source bytes")

    export_ref = request["input_export"]
    export_path = _resolve_project_path(root, export_ref["path"], "input export")
    _verify_file(export_path, export_ref["sha256"], "input export")
    predecessor = _load_json(export_path, "input export")
    if predecessor.get("snapshot_id") != export_ref["snapshot_id"]:
        raise SourceProjectionError("input export snapshot_id drift")
    if predecessor.get("wave_set_id") != export_ref["wave_set_id"]:
        raise SourceProjectionError("input export wave_set_id drift")
    if export_ref["legacy_source_locator_unit"] != "UNICODE_CODE_POINT":
        raise SourceProjectionError("legacy source locator unit was not explicitly bound")
    if predecessor.get("edges"):
        raise SourceProjectionError("B2 predecessor unexpectedly contains edges; review successor input")

    nodes = predecessor.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        raise SourceProjectionError("input export nodes are absent")
    node_ids = [node.get("id") for node in nodes]
    if any(not isinstance(node_id, str) for node_id in node_ids) or len(set(node_ids)) != len(node_ids):
        raise SourceProjectionError("input export node IDs are missing or duplicated")
    counts = Counter(node.get("evidence_class") for node in nodes)
    expected_counts = request["expected_class_counts"]
    if set(counts) != set(EXPECTED_FIVE_CLASSES) or dict(counts) != expected_counts:
        raise SourceProjectionError(
            "five-class source projection input mismatch; no class may be fabricated: "
            f"expected={expected_counts} observed={dict(counts)}"
        )

    schema_path = Path(__file__).resolve().parents[2] / "schemas/rase_graph.yaml"
    schema_sha256 = sha256_file(schema_path)
    request_digest = canonical_digest(request)
    snapshot_id = f"{predecessor['snapshot_id']}-b2-{request_digest[:12]}"
    normalized_nodes: list[dict] = []
    source_locator_count = 0
    for original in nodes:
        validate_node(original)
        node = copy.deepcopy(original)
        locator = node.get("locator")
        if not isinstance(locator, dict):
            raise SourceProjectionError(f"node locator absent: {node.get('id')}")
        if locator.get("locator_kind") == "SOURCE":
            if locator.get("revision_id") != source_ref["revision_id"]:
                raise SourceProjectionError(f"selected revision drift at node {node['id']}")
            if locator.get("relative_path") != source_ref["relative_path"]:
                raise SourceProjectionError(f"selected source path drift at node {node['id']}")
            node["locator"] = _normalize_span(
                text=text,
                raw=raw,
                boundaries=boundaries,
                start=locator.get("start_byte"),
                end=locator.get("end_byte"),
                start_line=locator.get("start_line"),
                end_line=locator.get("end_line"),
                source=source_ref,
                legacy_content_digest=locator.get("content_digest"),
            )
            source_locator_count += 1
        node["schema_digest"] = schema_sha256
        node["snapshot_id"] = snapshot_id
        node["admission_status"] = "VALIDATED"
        normalized_nodes.append(node)

    normalized_by_id = {node["id"]: node for node in normalized_nodes}
    edges: list[dict] = []
    for relation in request["explicit_relations"]:
        source_id = relation["source_node_id"]
        target_id = relation["target_node_id"]
        if source_id == target_id or source_id not in normalized_by_id or target_id not in normalized_by_id:
            raise SourceProjectionError(f"explicit relation endpoints are invalid: {relation['id']}")
        support = relation["support_locators"]
        support_node_ids = [item["node_id"] for item in support]
        if len(support) != 2 or set(support_node_ids) != {source_id, target_id}:
            raise SourceProjectionError(
                f"explicit relation must carry one source span for each endpoint: {relation['id']}"
            )
        normalized_support = []
        for item in support:
            if item["offset_unit"] != "UNICODE_CODE_POINT":
                raise SourceProjectionError("explicit support input unit must be UNICODE_CODE_POINT")
            if item["revision_id"] != source_ref["revision_id"]:
                raise SourceProjectionError("explicit support revision differs from selected revision")
            if item["relative_path"] != source_ref["relative_path"]:
                raise SourceProjectionError("explicit support path differs from selected source")
            locator = _normalize_span(
                text=text,
                raw=raw,
                boundaries=boundaries,
                start=item["start_offset"],
                end=item["end_offset"],
                start_line=item["start_line"],
                end_line=item["end_line"],
                source=source_ref,
            )
            if locator["source_span_digest"] != item["source_span_digest"]:
                raise SourceProjectionError(
                    f"explicit support digest drift for endpoint {item['node_id']}"
                )
            endpoint_locator = normalized_by_id[item["node_id"]]["locator"]
            if endpoint_locator.get("locator_kind") != "SOURCE":
                raise SourceProjectionError("explicit relation endpoint is not source-positioned")
            if not (
                endpoint_locator["start_byte"] <= locator["start_byte"]
                and locator["end_byte"] <= endpoint_locator["end_byte"]
            ):
                raise SourceProjectionError("explicit support span escapes its endpoint node")
            locator["node_id"] = item["node_id"]
            normalized_support.append(locator)
        edge = {
            "id": relation["id"],
            "source_node_id": source_id,
            "target_node_id": target_id,
            "edge_kind": "EXPLICIT_RELATION",
            "evidence_class": "SOURCE_EXPLICIT",
            "explicit_in_source": True,
            "support_locators": normalized_support,
            "content_digest": canonical_digest(
                {
                    "source_node_id": source_id,
                    "target_node_id": target_id,
                    "support_locators": normalized_support,
                }
            ),
            "schema_digest": schema_sha256,
            "snapshot_id": snapshot_id,
            "wave_set_id": predecessor["wave_set_id"],
            "admission_status": "VALIDATED",
        }
        try:
            validate_edge(edge)
        except ContractError as error:
            raise SourceProjectionError(str(error)) from error
        edges.append(edge)
    edge_ids = [edge["id"] for edge in edges]
    if len(set(edge_ids)) != len(edge_ids):
        raise SourceProjectionError("explicit relation IDs are duplicated")

    graph_snapshot = {
        "id": snapshot_id,
        "schema_digest": schema_sha256,
        "snapshot_id": snapshot_id,
        "wave_set_id": predecessor["wave_set_id"],
        "source_digest": source_ref["sha256"],
        "nodes": normalized_nodes,
        "edges": edges,
    }
    result = {
        "schema": "agng.sector13.b2-source-backed-projection-result.v1",
        "documentClass": "S13_B2_SOURCE_BACKED_PROJECTION_RESULT",
        "run_id": request["run_id"],
        "question_sha256": sha256_bytes(request["question"].encode("utf-8")),
        "request_digest": request_digest,
        "input_pins": {
            "source_archive_contract": {"path": str(archive_path), "sha256": request["source_archive_contract"]["sha256"]},
            "source_canon": {"path": str(canon_path), "sha256": request["source_canon"]["sha256"]},
            "source_revision": {
                "path": str(source_path),
                "revision_id": source_ref["revision_id"],
                "sha256": source_ref["sha256"],
                "bytes": len(raw),
            },
            "input_export": {"path": str(export_path), "sha256": export_ref["sha256"]},
        },
        "measurements": {
            "class_counts": dict(counts),
            "all_five_classes_present_without_fabrication": True,
            "source_locator_count": source_locator_count,
            "source_locator_roundtrip_count": source_locator_count,
            "legacy_locator_unit": "UNICODE_CODE_POINT",
            "normalized_locator_unit": "UTF8_BYTE",
            "explicit_relation_count": len(edges),
            "explicit_relation_ids": edge_ids,
            "selected_revision_enforced": True,
        },
        "graph_snapshot": graph_snapshot,
        "terminal": "B2_SOURCE_BACKED_FIVE_CLASS_PROJECTION_PASS",
        "effects": {
            "source_mutation": False,
            "registry_mutation": False,
            "canon_mutation": False,
            "durable_store_write": False,
            "model_call": False,
            "green": False,
            "live": False,
            "path1_hold": True,
        },
    }
    result["record_digest"] = canonical_digest(result)
    return result


def write_projection_result_create_once(
    result: dict,
    *,
    destination: Path,
    request: dict,
    project_root: Path,
) -> dict:
    """Write one canonical projection result with O_EXCL semantics."""

    destination = destination.resolve()
    expected_destination = Path(request["output"]["path"])
    if not expected_destination.is_absolute():
        expected_destination = (project_root.resolve() / expected_destination).resolve()
    else:
        expected_destination = expected_destination.resolve()
    if destination != expected_destination:
        raise SourceProjectionError("CLI destination differs from the request-bound output path")
    source_root = _resolve_project_path(project_root, request["source"]["root"], "source root")
    protected = [
        source_root,
        project_root.resolve() / "knowledge",
        project_root.resolve() / "docs/operations/canons",
        project_root.resolve() / ".sector12",
    ]
    try:
        assert_no_source_overlap(destination, protected)
    except ContractError as error:
        raise SourceProjectionError(str(error)) from error
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = (json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
    try:
        descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError as error:
        raise SourceProjectionError(f"create-once destination already exists: {destination}") from error
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return {
        "path": str(destination),
        "sha256": sha256_bytes(payload),
        "bytes": len(payload),
        "terminal": result["terminal"],
    }
