"""Exact-pin B4 entrypoint. Model calls require fresh external M06 evidence.

Read/compute only. Output is a private, create-once diagnostic/candidate bundle;
not a durable graph/cache mutation, final five-lens synthesis, audit or product.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import sys
import time
from importlib import metadata
from datetime import datetime, timezone
from pathlib import Path

from .b4 import B4Error, load_source_records
from .b4_prompts import PromptBudgetError
from .contracts import canonical_digest, sha256_file
from .inference import OllamaBinding, InferenceError
from .runtime import assemble_b4


def read_pin(ref, root):
    path = Path(ref["path"])
    if not path.is_absolute():
        path = root / path
    path = path.resolve()
    if root.resolve() not in path.parents or sha256_file(path) != ref["sha256"]:
        raise B4Error("INPUT_PIN_MISMATCH")
    return json.loads(path.read_text(encoding="utf-8"))


def utc(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


class M06Gate:
    """Verify admissions at each call; never mint ADMIT from a caller boolean."""
    PHASES = {"SOURCE_EMBEDDING": "OLLAMA_EMBED_BATCH",
              "QUERY_EMBEDDING": "OLLAMA_EMBED_BATCH",
              "CANDIDATE_GENERATION": "OLLAMA_GENERATION",
              "CRITIQUE_GENERATION": "OLLAMA_GENERATION"}

    def __init__(self, request, root):
        self.request, self.root = request, root
        self.started = time.monotonic()
        self.handle = None

    def __enter__(self):
        # Schema-valid evidence is necessary, not supplied by this entrypoint.
        refs = self.request.get("resource_admissions", {})
        for phase in ("OLLAMA_EMBED_BATCH", "OLLAMA_GENERATION"):
            if phase not in refs:
                raise B4Error("CURRENT_M06_INFERENCE_ADMISSION_ABSENT:" + phase)
        self._check("SOURCE_EMBEDDING")
        self._check("CANDIDATE_GENERATION")
        lock_path = self.root / "runtime/sector13-g-rag-op-constitutional-v2.4.0/B4_COMPUTE.lock"
        self.handle = lock_path.open("a+")
        try:
            fcntl.flock(self.handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.handle.close()
            raise B4Error("B4_COMPUTE_ALREADY_RUNNING") from None
        return self

    def __exit__(self, *exc):
        if self.handle:
            fcntl.flock(self.handle, fcntl.LOCK_UN)
            self.handle.close()

    def _check(self, phase):
        from jsonschema import validate
        refs = self.request.get("resource_admissions")
        if not isinstance(refs, dict) or self.PHASES[phase] not in refs:
            raise B4Error("CURRENT_M06_INFERENCE_ADMISSION_ABSENT:" + self.PHASES[phase])
        item = refs[self.PHASES[phase]]
        receipt = read_pin(item["receipt"], self.root)
        schema = read_pin(self.request["resource_receipt_schema"], self.root)
        validate(receipt, schema)
        expected = canonical_digest({k: v for k, v in receipt.items() if k != "record_digest"})
        if receipt["record_digest"] != expected:
            raise B4Error("M06_RECORD_DIGEST_MISMATCH")
        now = datetime.now(timezone.utc)
        if not utc(receipt["observed_at"]) <= now < utc(receipt["expires_at"]):
            raise B4Error("M06_NOT_CURRENT")
        if (receipt["decision"] != "ADMIT" or receipt["phase"] != self.PHASES[phase]
                or not receipt["resource_ready"] or not receipt["logical_ready"]):
            raise B4Error("M06_NOT_ADMITTED")
        if receipt["measurements"]["memory_pressure"] != "NORMAL":
            raise B4Error("M06_PRESSURE_NOT_NORMAL")
        for kind in ("host", "workload"):
            read_pin(item[kind + "_profile"], self.root)
            if item[kind + "_profile"]["sha256"] != receipt[kind + "_profile_digest"]:
                raise B4Error("M06_PROFILE_BINDING_MISMATCH")
        binding = read_pin(item["run_binding"], self.root)
        for key in ("run_id", "snapshot_sha256", "model_lock"):
            if binding.get(key) != self.request[key]:
                raise B4Error("M06_RUN_WORKLOAD_BINDING_MISMATCH:" + key)
        if (binding.get("admission_sha256") != item["receipt"]["sha256"]
                or binding.get("phase") != receipt["phase"]
                or binding.get("max_elapsed_seconds", 0) not in range(1, 601)
                or binding.get("max_generated_tokens") != 512
                or binding.get("embedding_batch_size") != 8
                or binding.get("b4_includes_small_mlx_normalization") is not True):
            raise B4Error("M06_EXACT_B4_BUDGET_BINDING_ABSENT")
        if time.monotonic() - self.started >= binding["max_elapsed_seconds"]:
            raise B4Error("B4_DEADLINE_EXPIRED")

    def __call__(self, phase):
        self._check(phase)


def verify_component_lock(selection, root):
    lock = read_pin(selection["component_lock"], root)
    if sys.version.split()[0] != lock["python"]["version"]:
        raise B4Error("PYTHON_VERSION_DRIFT")
    requirements = Path(lock["python"]["lockFile"]).resolve()
    if root.resolve() not in requirements.parents or sha256_file(requirements) != lock["python"]["lockSha256"]:
        raise B4Error("DEPENDENCY_LOCK_DRIFT")
    expected = {"mlx": lock["inference"]["mlxVersion"],
                "llama-index-core": lock["orchestration"]["llamaIndexVersion"],
                "pydantic": lock["schema"]["pydanticVersion"]}
    pinned = dict(re.findall(r"^([A-Za-z0-9_-]+)==([^\s;]+)", requirements.read_text(), re.M))
    for name, version in expected.items():
        if not version or pinned.get(name) != version or metadata.version(name) != version:
            raise B4Error("DEPENDENCY_VERSION_DRIFT:" + name)
    jsonschema_version = selection.get("auxiliary_dependency_versions", {}).get("jsonschema")
    if not jsonschema_version or metadata.version("jsonschema") != jsonschema_version:
        raise B4Error("DEPENDENCY_VERSION_DRIFT:jsonschema")
    model = selection["model_lock"]
    for key, field in (("embedding_model", "embeddingModel"),
                       ("embedding_model_digest", "embeddingModelSha256"),
                       ("generation_model", "generationModel"),
                       ("generation_model_digest", "generationModelSha256"),
                       ("dimension", "embeddingDimension")):
        if model[key] != lock["inference"][field]:
            raise B4Error("COMPONENT_MODEL_LOCK_MISMATCH:" + key)
    # Version and lock-byte validation, not a claim of wheel-by-wheel attestation.


def verify_selection(selection, root):
    package = (root / selection["package_root"]).resolve()
    expected = root / "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.4.1"
    if package != expected.resolve() or Path(__file__).resolve().parents[2] != package:
        raise B4Error("EFFECTIVE_PACKAGE_IMPORT_MISMATCH")
    manifest = package / "MANIFEST.sha256"
    if sha256_file(manifest) != selection["manifest_sha256"]:
        raise B4Error("SELECTED_MANIFEST_MISMATCH")
    for line in manifest.read_text().splitlines():
        digest, relative = line.split("  ", 1)
        p = (package / relative).resolve()
        if package not in p.parents or sha256_file(p) != digest:
            raise B4Error("PACKAGE_FILE_DRIFT")
    import agng_grag_op.runtime as effective
    runtime = Path(effective.__file__).resolve()
    if runtime != package / "src/agng_grag_op/runtime.py" or sha256_file(runtime) != selection["assembly_sha256"]:
        raise B4Error("EFFECTIVE_RUNTIME_IMPORT_MISMATCH")
    authority = read_pin(selection["owner_authority"], root)
    if (authority.get("authorization") != "OWNER_AUTHORIZE_BUILD_VERIFY_AND_SELECT_B4_EFFECTIVE_RUNTIME_SUCCESSOR_V2_4_0"
            or selection["owner_authority"]["sha256"] != "e9fed2dd41d6be41ba39b2aa239cf0a5e05a515b5bf3173c4f49953ffd69b5e1"):
        raise B4Error("B4_SELECTION_AUTHORITY_MISMATCH")
    verify_successor_adoption(selection, root)
    verify_component_lock(selection, root)
    return package


def verify_successor_adoption(selection, root):
    """Base v2.4 authority is necessary but does not select these new bytes.

    The exact external Owner receipt must be supplied by a separately admitted
    selection. No builder/test/caller boolean creates it, and this package does
    not write Owner records. The receipt's hash is covered by selection-sha.
    """
    ref = selection.get("successor_adoption")
    if not isinstance(ref, dict):
        raise B4Error("B4_SUCCESSOR_EXACT_OWNER_ADOPTION_ABSENT")
    path = (root / ref.get("path", "")).resolve()
    owner_root = (root / ".agng/state/owner/s13").resolve()
    if owner_root not in path.parents:
        raise B4Error("B4_SUCCESSOR_ADOPTION_NOT_OWNER_OFFICE")
    adoption = read_pin(ref, root)
    expected = {
        "documentClass": "OWNER_B4_PROMPT_BUDGET_SUCCESSOR_ADOPTION",
        "issuedBy": "OWNER", "status": "ADOPTED_FOR_BOUNDED_B4_PROOF",
        "packageRoot": "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.4.1",
        "manifestSha256": selection["manifest_sha256"],
        "predecessorManifestSha256": "c7688216790d9381d39c072dc142d367b4d8dfefac0b2ba16c266ca3cede11b6",
        "run_id": selection["run_id"], "snapshot_sha256": selection["snapshot_sha256"],
        "model_lock": selection["model_lock"],
        "promptPackingPolicy": "RANKED_PREFIX_WHOLE_SPANS_NO_TRUNCATION",
        "maxGeneratedTokens": 512, "generationContextTokens": 8192,
        "freshG0M06Required": True, "path1Hold": True,
    }
    if canonical_digest({key: adoption.get(key) for key in expected}) != canonical_digest(expected):
        raise B4Error("B4_SUCCESSOR_OWNER_ADOPTION_SCOPE_MISMATCH")
    # Digest-bound Owner-office evidence, not a cryptographic signature claim.


def execute(request, selection, root, *, progress=None):
    package = verify_selection(selection, root)
    for key in ("run_id", "model_lock", "projection", "snapshot_sha256", "question", "differential_question", "resource_receipt_schema"):
        if request[key] != selection[key]:
            raise B4Error("SELECTION_REQUEST_SCOPE_MISMATCH:" + key)
    projection = read_pin(request["projection"], root)
    records = load_source_records(projection, expected_run=request["run_id"],
                                  expected_snapshot=request["snapshot_sha256"],
                                  source_root=root / "CERG-R(ASe)LDLOMLAN SOURCE")
    binding = OllamaBinding(**request["model_lock"])
    with M06Gate(request, root) as admission:
        runtime = assemble_b4(records, binding, run_id=request["run_id"],
                              snapshot_sha256=request["snapshot_sha256"], before_call=admission)
        gateway = runtime.gateway
        if progress is not None:
            progress["service"] = gateway.services["OLLAMA_MLX"]
        base_query = {"run_id": request["run_id"], "question": request["question"],
                      "max_resonance_neighbors": 4}
        retrieved = gateway.retrieve_asrr(base_query, projection["graph_snapshot"])
        alternate = gateway.retrieve_asrr({**base_query, "question": request["differential_question"]},
                                          projection["graph_snapshot"])
        remaining = [r["id"] for r in records if r["id"] not in retrieved["seed_ids"]]
        subset = gateway.retrieve_asrr({**base_query, "evidence_ids": remaining}, projection["graph_snapshot"])
        if retrieved["seed_ids"] == alternate["seed_ids"] or set(retrieved["seed_ids"]) & set(subset["seed_ids"]):
            raise B4Error("DIFFERENTIAL_RETRIEVAL_PROOF_FAILED")
        state = {"subgraph": retrieved, "graph_snapshot": projection["graph_snapshot"]}
        candidate = gateway.c0_weave(state)
        state["candidate"] = candidate
        # Model critique only. This is expressly not an A0-office assertion.
        critique = gateway.services["OLLAMA_MLX"].critique(state, actor="MODEL")
        service = gateway.services["OLLAMA_MLX"]
        result = {"status": "PASS", "terminal": "B4_REAL_RETRIEVAL_AND_INFERENCE_SCOPED_PROOF_PASS",
                  "run_id": request["run_id"], "snapshot_sha256": request["snapshot_sha256"],
                  "manifest_sha256": selection["manifest_sha256"],
                  "effective_assembly_sha256": selection["assembly_sha256"],
                  "source_records": len(records), "embedding_rows": len(service.embedding_rows()),
                  "retrieval": retrieved, "differential_query": alternate, "differential_source_subset": subset,
                  "candidate": candidate, "critique": critique, "calls": service.calls,
                  "promptMeasurements": service.prompt_measurements,
                  "elapsed_seconds": time.monotonic() - admission.started,
                  "durableStoreWrite": False, "g0LeaseConsumed": False,
                  "fullPlayablePass": False, "independentA0Audit": False,
                  "path1Hold": True, "green": False, "liveClaim": False}
    # Check immutable source again after bounded calls. No revision repair.
    load_source_records(projection, expected_run=request["run_id"],
                        expected_snapshot=request["snapshot_sha256"],
                        source_root=root / "CERG-R(ASe)LDLOMLAN SOURCE")
    return result


def failure_result(error, request, progress):
    # Preserve progress metadata only; exception text from arbitrary libraries
    # can contain source/model text. Completed-call absence is never proof of
    # zero calls in the phase that failed before its receipt was appended.
    reason = str(error) if isinstance(error, (B4Error, InferenceError, PromptBudgetError)) else type(error).__name__
    service = progress.get("service")
    partial = service.redacted_progress() if service else {
        "currentPhase": "BEFORE_RUNTIME_ASSEMBLY", "completedCalls": [],
        "modelRuntimeAssembled": False}
    return {"status": "BLOCKED", "terminal": "B4_PROOF_BLOCKED", "missList": [reason],
            "run_id": request["run_id"], "b4Pass": False, "partialExecution": partial,
            "durableStoreWrite": False, "green": False, "liveClaim": False,
            "path1Hold": True, "automaticRetry": False}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--selection", type=Path, required=True)
    p.add_argument("--selection-sha", required=True)
    p.add_argument("--request", type=Path, required=True)
    p.add_argument("--request-sha", required=True)
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    root = Path(__file__).resolve().parents[4]
    output = args.output.resolve()
    receipt_root = root / ".agng/state/c0/s13"
    if receipt_root not in output.parents or output.exists():
        raise SystemExit("OUTPUT_MUST_BE_NEW_C0_RECEIPT")
    selection = read_pin({"path": str(args.selection), "sha256": args.selection_sha}, root)
    request = read_pin({"path": str(args.request), "sha256": args.request_sha}, root)
    progress = {}
    try:
        result = execute(request, selection, root, progress=progress)
    except Exception as error:
        result = failure_result(error, request, progress)
    result.update({"documentClass": "M_C0_S13_B4_EFFECTIVE_RUNTIME_PROOF", "createOnce": True,
                   "request_sha256": args.request_sha, "selection_sha256": args.selection_sha,
                   "issuedAtUtc": datetime.now(timezone.utc).isoformat()})
    payload = (json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode()
    from .receipts import write_atomic_bytes_create_once
    write_atomic_bytes_create_once(output, payload)
    digest = sha256_file(output)
    with Path(str(output) + ".sha256").open("x") as handle:
        handle.write(f"{digest}  {output.name}\n")
    print(json.dumps({"status": result["status"], "path": str(output), "sha256": digest,
                      "bytes": len(payload), "missList": result.get("missList", [])}))
    return 0 if result["status"] == "PASS" else 2


if __name__ == "__main__":
    raise SystemExit(main())
