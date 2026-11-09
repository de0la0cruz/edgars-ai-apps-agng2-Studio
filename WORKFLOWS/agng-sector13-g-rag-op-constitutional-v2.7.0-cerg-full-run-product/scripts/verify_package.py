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
    if package["version"] != "2.7.0":
        fail("package successor version mismatch")
    expected_status = "FULL_RUN_PRODUCT_SUCCESSOR_IMPLEMENTED_NOT_SELECTED"
    if package["status"] != expected_status:
        fail("package successor status mismatch")
    if package.get("productName") != "CERG-R(ASe)LDLOMLAN":
        fail("product name mismatch")
    if package["successorOf"] != "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.6.1-b10-activation-successor":
        fail("activated predecessor binding mismatch")
    predecessor_manifest = ROOT.parent / "agng-sector13-g-rag-op-constitutional-v2.6.1-b10-activation-successor/MANIFEST.sha256"
    if digest(predecessor_manifest) != "7d7bbf5def817a5fc68ae80303bf2720083cfaf1ebab7eaeea0575f5a79947aa":
        fail("activated v2.6.1 predecessor manifest drift")
    for line in predecessor_manifest.read_text().splitlines():
        expected, relative = line.split("  ", 1)
        if digest(predecessor_manifest.parent / relative) != expected:
            fail("B9 predecessor file drift: " + relative)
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
    write_gateway = policy["writeGateway"]
    if write_gateway["requiresFreshG0CurrentnessOnEveryWritePath"] is not True:
        fail("fresh G0 currentness is not required")
    if write_gateway["consumeOnlyOnAdmittedDurableWriteSet"] is not True:
        fail("consume-on-write boundary is absent")
    if write_gateway["sameIdDifferentBytes"] != "CONFLICT_QUARANTINE":
        fail("same-ID conflict policy drift")
    if write_gateway["atomicExportFinalization"] != "CREATE_ONCE_NO_REPLACE":
        fail("atomic export policy drift")
    if write_gateway["supportSeats"] != {
        "DELTA_LAKE": "MINI/C1",
        "LANCEDB": "MINI/G1",
        "NEO4J": "MINI/G0",
    }:
        fail("B3 support-seat map drift")
    if write_gateway["forbiddenSupportSeat"] != "MINI/G4":
        fail("G4 exclusion drift")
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
    write_plan_schema = json.loads(
        (ROOT / "schemas/store-write-plan.v1.schema.json").read_text(encoding="utf-8")
    )
    if write_plan_schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        fail("B3 store/write plan is not draft 2020-12")
    for relative in [
        "schemas/operator-case.v1.schema.json",
        "schemas/operator-evidence.v1.schema.json",
        "schemas/operator-checkpoint.v1.schema.json",
    ]:
        schema = json.loads((ROOT / relative).read_text(encoding="utf-8"))
        if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
            fail(f"B9 operator schema is not draft 2020-12: {relative}")
    operator = (ROOT / "src/agng_grag_op/operator_surface.py").read_text(encoding="utf-8")
    for token in [
        "PLAN_READY",
        "ADMITTED_WAITING_RESULTS",
        "EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE",
        "AUDIT_PASSED_WAITING_REGISTRATION",
        "conflicting duplicate evidence",
        "result unavailable; named waits remain",
        "registration does not bind the exact candidate and audit",
        "candidate contains zero claims",
        "candidate answer is canned or lacks supported substance",
        "does not match source bytes",
        "write_atomic_json_create_once",
    ]:
        if token not in operator:
            fail(f"B9 operator guard absent: {token}")
    product = (ROOT / "src/agng_grag_op/product.py").read_text(encoding="utf-8")
    for token in [
        "CERG_FULL_RUN_WAITING",
        "CERG_FULL_RUN_COMPLETE",
        "activation boot is stale",
        "existing run is bound to another plan",
        "existing run is bound to another operator case",
        "verify_state_root",
        "G0_GUARDED_WRITE",
    ]:
        if token not in product:
            fail(f"reusable product-face guard absent: {token}")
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
    boundary = (ROOT / "src/agng_grag_op/write_boundary.py").read_text(encoding="utf-8")
    for token in [
        "fresh G0 currentness proof is absent or false",
        "writer lease is BOUND_NOT_CONSUMABLE",
        "same identity has different bytes",
        "BOUND_NOT_CONSUMED_TO_CONSUMED_ON_WRITE",
        '"STAGE_DELTA": "MINI/C1"',
        '"BUILD_VECTOR_CACHE": "MINI/G1"',
        '"ADMIT_GRAPH": "MINI/G0"',
    ]:
        if token not in boundary:
            fail(f"B3 boundary guard absent: {token}")
    receipts = (ROOT / "src/agng_grag_op/receipts.py").read_text(encoding="utf-8")
    if "os.replace" in receipts or "os.link(temporary, path)" not in receipts:
        fail("atomic create-once finalizer is not hard-link based")
    for relative in [
        "src/agng_grag_op/ledger.py",
        "src/agng_grag_op/vector_cache.py",
        "src/agng_grag_op/graph_store.py",
        "src/agng_grag_op/export.py",
        "src/agng_grag_op/gateway.py",
    ]:
        source = (ROOT / relative).read_text(encoding="utf-8")
        if "authorization" not in source:
            fail(f"B3 authorization absent from {relative}")
    return {"components": len(required), "activation_gates": len(gates["activationRequires"])}


def main() -> int:
    report = {
        "status": "FULL_RUN_PRODUCT_SUCCESSOR_IMPLEMENTED_NOT_SELECTED",
        "manifested_files": verify_manifest(),
        "json_files": verify_json(),
        "python_files": verify_python(),
        **verify_contracts(),
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
