#!/usr/bin/env python3
"""Verify the static Sector 13 v2 replacement package."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "MANIFEST.sha256"


def fail(message: str) -> None:
    raise SystemExit(f"VERIFY_FAIL: {message}")


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def included(path: Path) -> bool:
    relative = path.relative_to(ROOT)
    if relative == Path("MANIFEST.sha256"):
        return False
    if "runtime" in relative.parts or "__pycache__" in relative.parts:
        return False
    if path.suffix in {".pyc", ".pyo"} or path.name == ".DS_Store":
        return False
    return path.is_file()


def verify_manifest() -> int:
    if not MANIFEST.is_file():
        fail("MANIFEST.sha256 is absent")
    expected = {}
    for number, line in enumerate(MANIFEST.read_text(encoding="utf-8").splitlines(), 1):
        if "  " not in line:
            fail(f"malformed manifest line {number}")
        value, relative = line.split("  ", 1)
        if len(value) != 64:
            fail(f"invalid digest at manifest line {number}")
        expected[relative] = value
    actual = {
        path.relative_to(ROOT).as_posix(): digest(path)
        for path in ROOT.rglob("*")
        if included(path)
    }
    if set(expected) != set(actual):
        missing = sorted(set(expected) - set(actual))
        untracked = sorted(set(actual) - set(expected))
        fail(f"manifest file-set mismatch missing={missing} untracked={untracked}")
    drift = [path for path in expected if expected[path] != actual[path]]
    if drift:
        fail(f"manifest digest drift: {drift}")
    return len(actual)


def verify_json() -> int:
    count = 0
    for path in ROOT.rglob("*.json"):
        if "runtime" in path.parts:
            continue
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except Exception as error:
            fail(f"invalid JSON {path.relative_to(ROOT)}: {error}")
        count += 1
    return count


def verify_python() -> int:
    count = 0
    for path in ROOT.rglob("*.py"):
        if "__pycache__" in path.parts:
            continue
        try:
            compile(path.read_text(encoding="utf-8"), str(path), "exec")
        except SyntaxError as error:
            fail(f"Python syntax error {path.relative_to(ROOT)}: {error}")
        count += 1
    return count


def verify_contracts() -> dict:
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    policy = json.loads((ROOT / "config/policy.v2.0.json").read_text(encoding="utf-8"))
    stack = json.loads(
        (ROOT / "config/constitutional-stack.v2.0.json").read_text(encoding="utf-8")
    )
    gates = json.loads((ROOT / "machine/component-gates.json").read_text(encoding="utf-8"))
    expected_protocol = "AGNG-SECTOR13-G-RAG-OP-CONSTITUTIONAL/2.0.0"
    if package["protocol"] != expected_protocol or policy["protocol"] != expected_protocol:
        fail("protocol identity mismatch")
    if package["version"] != "2.2.0":
        fail("package successor version mismatch")
    if package["status"] != "PACKAGE_VERIFIED_PLAYABLE_B2_SUCCESSOR_CANDIDATE_NOT_ACTIVE":
        fail("package successor status mismatch")
    if package["successorOf"] != "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.1.0":
        fail("B2 predecessor binding mismatch")
    required = {
        "NEO4J",
        "LLAMAINDEX",
        "LANGGRAPH",
        "APACHE_SPARK",
        "PYDANTIC_LINKML",
        "OLLAMA_MLX",
        "DELTA_LAKE",
        "LANCEDB",
    }
    observed = {item["id"] for item in stack["components"] if item["required"] is True}
    if observed != required:
        fail(f"constitutional component mismatch: {sorted(observed)}")
    if policy["supersession"]["v1MayBeActivated"] is not False:
        fail("v1 activation is not prohibited")
    if policy["truthSemantics"]["meaning"] != "ADMITTED_TYPED_GRAPH_STATE_ONLY":
        fail("Neo4j truth meaning drift")
    if policy["writeGateway"]["singleWriter"] != "MINI/G0":
        fail("G0 single-writer drift")
    if policy["sourceSafety"]["autoCanonPromotion"] is not False:
        fail("automatic canon promotion enabled")
    if gates["greenToken"] != "LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE":
        fail("green token drift")
    compose = (ROOT / "compose.yaml").read_text(encoding="utf-8")
    if "127.0.0.1:" not in compose or ":latest" in compose:
        fail("Neo4j compose is not loopback/digest-safe")
    pyproject = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
    for token in [
        "langgraph",
        "llama-index",
        "neo4j",
        "lancedb",
        "mlx",
        "pyspark==3.5.7",
        "delta-spark",
        "linkml",
        "pydantic",
        "jsonschema",
    ]:
        if token not in pyproject:
            fail(f"missing constitutional dependency: {token}")
    run_plan_schema = json.loads(
        (ROOT / "schemas/playable-run-plan.v1.schema.json").read_text(encoding="utf-8")
    )
    if run_plan_schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        fail("playable RunPlan is not draft 2020-12")
    source_projection_schema = json.loads(
        (ROOT / "schemas/source-backed-projection-request.v1.schema.json").read_text(
            encoding="utf-8"
        )
    )
    if source_projection_schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        fail("B2 source projection request is not draft 2020-12")
    gateway = (ROOT / "src/agng_grag_op/gateway.py").read_text(encoding="utf-8")
    if ".project_wave(" in gateway:
        fail("positional project_wave shadow path remains in gateway")
    projection = (ROOT / "src/agng_grag_op/source_projection.py").read_text(encoding="utf-8")
    for token in [
        "UNICODE_CODE_POINT",
        "UTF8_BYTE",
        "source_span_digest",
        "os.O_EXCL",
        "five-class source projection input mismatch",
    ]:
        if token not in projection:
            fail(f"B2 source-backed projection guard absent: {token}")
    return {"components": len(required), "activation_gates": len(gates["activationRequires"])}


def main() -> int:
    report = {
        "status": "PACKAGE_VERIFIED_PLAYABLE_B2_SUCCESSOR_CANDIDATE_NOT_ACTIVE",
        "manifested_files": verify_manifest(),
        "json_files": verify_json(),
        "python_files": verify_python(),
        **verify_contracts(),
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
