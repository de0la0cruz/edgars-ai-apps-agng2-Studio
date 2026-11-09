"""Immutable B9 operator checkpoints for plan, status, resume, and result.

This control layer never performs producer work or durable store writes.  It
records exact evidence already produced by admitted workflow stages and derives
the next named wait from those bytes.
"""

from __future__ import annotations

import copy
import hashlib
import json
import re
from pathlib import Path

from .contracts import canonical_digest, sha256_file
from .receipts import ReceiptConflict, write_atomic_json_create_once


class OperatorSurfaceError(RuntimeError):
    """An operator checkpoint or supplied evidence failed closed."""


CHECKPOINT_SCHEMA = "agng.sector13.operator-checkpoint.v1"
CASE_SCHEMA = "agng.sector13.operator-case.v1"
EVIDENCE_SCHEMA = "agng.sector13.operator-evidence.v1"
REQUIRED_RESULTS = (
    "RESULT_REGISTRY",
    "RESULT_EXCHANGE",
    "RESULT_ASTSP",
    "RESULT_SSE",
    "RESULT_RASE_SPARK",
)
EVIDENCE_KINDS = ("ADMISSION", *REQUIRED_RESULTS, "CANDIDATE", "AUDIT", "REGISTRATION")
EXPECTED_STATUS = {
    "ADMISSION": "ADMITTED",
    **{kind: "ACCEPTED" for kind in REQUIRED_RESULTS},
    "CANDIDATE": "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
    "AUDIT": "PASS",
    "REGISTRATION": "G0_REGISTERED_PROPOSED_NOT_CANONICAL_NOT_APPROVED",
}
_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_HEX64 = re.compile(r"^[0-9a-f]{64}$")
_CANNED_ANSWERS = {
    "answer unavailable",
    "bounded answer",
    "generated answer",
    "i cannot answer",
    "i don't know",
    "no answer",
    "not enough information",
    "unknown",
}


def _exact_keys(value: dict, expected: set[str], label: str) -> None:
    if not isinstance(value, dict):
        raise OperatorSurfaceError(f"{label} must be an object")
    missing = sorted(expected - set(value))
    extra = sorted(set(value) - expected)
    if missing or extra:
        raise OperatorSurfaceError(f"{label} shape mismatch: missing={missing} extra={extra}")


def _artifact_ref(path: Path) -> dict:
    resolved = path.expanduser().resolve()
    if not resolved.is_file():
        raise OperatorSurfaceError(f"artifact is absent: {resolved}")
    return {
        "path": str(resolved),
        "sha256": sha256_file(resolved),
        "bytes": resolved.stat().st_size,
    }


def _validate_ref(reference: dict, label: str) -> Path:
    _exact_keys(reference, {"path", "sha256", "bytes"}, label)
    path = Path(reference["path"])
    if not path.is_absolute() or not path.is_file():
        raise OperatorSurfaceError(f"{label} is absent or not absolute: {path}")
    if path.stat().st_size != reference["bytes"]:
        raise OperatorSurfaceError(f"{label} byte count drift: {path}")
    if sha256_file(path) != reference["sha256"]:
        raise OperatorSurfaceError(f"{label} digest drift: {path}")
    return path


def _load_json(path: Path, label: str) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise OperatorSurfaceError(f"{label} is not readable JSON: {path}: {error}") from error
    if not isinstance(value, dict):
        raise OperatorSurfaceError(f"{label} must be a JSON object: {path}")
    return value


def _assert_destination(destination: Path, output_root: Path) -> Path:
    if not destination.is_absolute():
        raise OperatorSurfaceError("operator checkpoint destination must be absolute")
    resolved = destination.resolve(strict=False)
    root = output_root.resolve(strict=False)
    if resolved == root or root not in resolved.parents:
        raise OperatorSurfaceError(f"operator checkpoint escapes run output root: {resolved}")
    return resolved


def _state_digest(state: dict) -> str:
    payload = copy.deepcopy(state)
    payload.pop("state_digest", None)
    return canonical_digest(payload)


def _derive_stage(evidence: dict[str, dict]) -> tuple[str, list[str]]:
    present = set(evidence)
    if "ADMISSION" not in present:
        if present:
            raise OperatorSurfaceError("evidence exists before ADMISSION")
        return "PLAN_READY", ["ADMISSION"]
    missing_results = [kind for kind in REQUIRED_RESULTS if kind not in present]
    if missing_results:
        forbidden = present & {"CANDIDATE", "AUDIT", "REGISTRATION"}
        if forbidden:
            raise OperatorSurfaceError(
                f"post-barrier evidence exists before five results: {sorted(forbidden)}"
            )
        return "ADMITTED_WAITING_RESULTS", missing_results
    if "CANDIDATE" not in present:
        if present & {"AUDIT", "REGISTRATION"}:
            raise OperatorSurfaceError("audit or registration exists before CANDIDATE")
        return "EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE", ["CANDIDATE"]
    if "AUDIT" not in present:
        if "REGISTRATION" in present:
            raise OperatorSurfaceError("registration exists before AUDIT")
        return "CANDIDATE_READY_WAITING_AUDIT", ["AUDIT"]
    if "REGISTRATION" not in present:
        return "AUDIT_PASSED_WAITING_REGISTRATION", ["REGISTRATION"]
    return "COMPLETE", []


def _validate_case(case: dict, run_id: str) -> None:
    _exact_keys(case, {"schema", "run_id", "case_id", "question"}, "operator case")
    if case["schema"] != CASE_SCHEMA:
        raise OperatorSurfaceError("operator case schema mismatch")
    if case["run_id"] != run_id:
        raise OperatorSurfaceError("operator case run_id differs from plan")
    if not isinstance(case["case_id"], str) or not _ID.fullmatch(case["case_id"]):
        raise OperatorSurfaceError("operator case_id is invalid")
    if not isinstance(case["question"], str) or not case["question"].strip():
        raise OperatorSurfaceError("operator question is empty")


def _resolve_candidate_source(artifact: dict, artifact_path: Path) -> tuple[Path, bytes]:
    source = artifact.get("source")
    if not isinstance(source, dict) or set(source) != {"path", "sha256", "bytes"}:
        raise OperatorSurfaceError("candidate source reference is absent or malformed")
    if (
        not isinstance(source["path"], str)
        or not source["path"].strip()
        or not isinstance(source["sha256"], str)
        or not _HEX64.fullmatch(source["sha256"])
        or not isinstance(source["bytes"], int)
        or isinstance(source["bytes"], bool)
        or source["bytes"] < 0
    ):
        raise OperatorSurfaceError("candidate source reference is absent or malformed")
    source_relative = Path(source["path"])
    if source_relative.is_absolute() or ".." in source_relative.parts:
        raise OperatorSurfaceError("candidate source path must be repository-relative")
    source_path = next(
        (
            (parent / source_relative).resolve()
            for parent in (artifact_path.parent, *artifact_path.parents)
            if (parent / source_relative).is_file()
        ),
        None,
    )
    if source_path is None:
        raise OperatorSurfaceError(f"candidate source is absent: {source_relative}")
    source_bytes = source_path.read_bytes()
    if len(source_bytes) != source["bytes"] or sha256_file(source_path) != source["sha256"]:
        raise OperatorSurfaceError("candidate source bytes or digest drift")
    return source_path, source_bytes


def _validate_candidate(artifact: dict, artifact_path: Path) -> None:
    if artifact.get("status") != EXPECTED_STATUS["CANDIDATE"]:
        raise OperatorSurfaceError("candidate artifact status is not truth-neutral")
    if artifact.get("sourceLocalOnly") is not True:
        raise OperatorSurfaceError("candidate must declare sourceLocalOnly true")
    if artifact.get("canonicalTruthClaimed") is not False:
        raise OperatorSurfaceError("candidate must declare canonicalTruthClaimed false")
    source_path, source_bytes = _resolve_candidate_source(artifact, artifact_path)

    answer = artifact.get("answer")
    if not isinstance(answer, str) or not answer.strip():
        raise OperatorSurfaceError("candidate answer is empty")
    normalized_answer = " ".join(answer.casefold().split()).rstrip(".!?")
    if len(normalized_answer) < 32 or normalized_answer in _CANNED_ANSWERS:
        raise OperatorSurfaceError("candidate answer is canned or lacks supported substance")

    limitations = artifact.get("limitations")
    if not isinstance(limitations, str) or len(limitations.strip()) < 16:
        raise OperatorSurfaceError("candidate limitations are absent or vacuous")

    claims = artifact.get("claims")
    if not isinstance(claims, list) or not claims:
        raise OperatorSurfaceError("candidate contains zero claims")
    seen_claim_ids: set[str] = set()
    for index, claim in enumerate(claims):
        if not isinstance(claim, dict):
            raise OperatorSurfaceError(f"candidate claim {index} is not an object")
        claim_id = claim.get("claim_id", claim.get("id"))
        if not isinstance(claim_id, str) or not _ID.fullmatch(claim_id):
            raise OperatorSurfaceError(f"candidate claim {index} has an invalid id")
        if claim_id in seen_claim_ids:
            raise OperatorSurfaceError(f"candidate claim id is duplicated: {claim_id}")
        seen_claim_ids.add(claim_id)
        text = claim.get("text")
        if not isinstance(text, str) or len(text.strip()) < 8:
            raise OperatorSurfaceError(f"candidate claim {claim_id} is vacuous")
        citations = claim.get("citations")
        if not isinstance(citations, list) or not citations:
            raise OperatorSurfaceError(f"candidate claim {claim_id} is uncited")
        for citation_index, citation in enumerate(citations):
            if not isinstance(citation, dict):
                raise OperatorSurfaceError(
                    f"candidate claim {claim_id} citation {citation_index} is not an object"
                )
            start = citation.get("start_offset")
            end = citation.get("end_offset")
            digest = citation.get("text_digest")
            if (
                citation.get("offset_unit") != "UTF8_BYTE"
                or not isinstance(start, int)
                or isinstance(start, bool)
                or not isinstance(end, int)
                or isinstance(end, bool)
                or start < 0
                or end <= start
                or not isinstance(digest, str)
                or not _HEX64.fullmatch(digest)
                or not isinstance(citation.get("relative_path"), str)
                or not citation["relative_path"].strip()
            ):
                raise OperatorSurfaceError(
                    f"candidate claim {claim_id} citation {citation_index} is unresolved"
                )
            if Path(citation["relative_path"]).name != source_path.name:
                raise OperatorSurfaceError(
                    f"candidate claim {claim_id} citation {citation_index} names another source"
                )
            if end > len(source_bytes) or hashlib.sha256(source_bytes[start:end]).hexdigest() != digest:
                raise OperatorSurfaceError(
                    f"candidate claim {claim_id} citation {citation_index} does not match source bytes"
                )


def _validate_evidence_semantics(kind: str, artifact_path: Path, bindings: dict) -> None:
    if kind not in {"CANDIDATE", "AUDIT", "REGISTRATION"}:
        return
    artifact = _load_json(artifact_path, f"{kind.lower()} artifact")
    if kind == "CANDIDATE":
        _validate_candidate(artifact, artifact_path)
    if kind == "AUDIT":
        decision = artifact.get("DECISION", artifact.get("decision"))
        if decision != "PASS":
            raise OperatorSurfaceError("audit artifact does not carry PASS")
        subject = artifact.get("subject")
        if isinstance(subject, dict) and subject.get("sha256") not in {
            None,
            bindings.get("candidate_sha256"),
        }:
            raise OperatorSurfaceError("audit artifact subject differs from candidate binding")
    if kind == "REGISTRATION":
        if artifact.get("terminal") != EXPECTED_STATUS[kind]:
            raise OperatorSurfaceError("registration artifact terminal mismatch")
        candidate = artifact.get("candidate")
        audit = artifact.get("audit")
        if isinstance(candidate, dict) and candidate.get("sha256") not in {
            None,
            bindings.get("candidate_sha256"),
        }:
            raise OperatorSurfaceError("registration artifact candidate digest mismatch")
        if isinstance(audit, dict) and audit.get("sha256") not in {
            None,
            bindings.get("audit_sha256"),
        }:
            raise OperatorSurfaceError("registration artifact audit digest mismatch")


def create_plan_checkpoint(plan_path: Path, plan: dict, case_path: Path, destination: Path) -> dict:
    case = _load_json(case_path, "operator case")
    _validate_case(case, plan["run_id"])
    dest = _assert_destination(destination, Path(plan["output"]["resolved_run_root"]))
    state = {
        "schema": CHECKPOINT_SCHEMA,
        "run_id": plan["run_id"],
        "wave_set_id": plan["wave_set_id"],
        "case_id": case["case_id"],
        "plan": {**_artifact_ref(plan_path), "canonical_digest": canonical_digest(plan)},
        "case": _artifact_ref(case_path),
        "output_root": str(Path(plan["output"]["resolved_run_root"]).resolve()),
        "previous_checkpoint": None,
        "evidence": {},
        "stage": "PLAN_READY",
        "waits": ["ADMISSION"],
        "result_ready": False,
        "effects_performed": False,
        "green": False,
        "live": False,
    }
    state["state_digest"] = _state_digest(state)
    try:
        written = write_atomic_json_create_once(dest, state)
    except ReceiptConflict as error:
        raise OperatorSurfaceError(str(error)) from error
    return {"state": state, "checkpoint": written}


def load_checkpoint(path: Path) -> dict:
    resolved = path.expanduser().resolve()
    state = _load_json(resolved, "operator checkpoint")
    expected = {
        "schema", "run_id", "wave_set_id", "case_id", "plan", "case", "output_root",
        "previous_checkpoint", "evidence", "stage", "waits", "result_ready",
        "effects_performed", "green", "live", "state_digest",
    }
    _exact_keys(state, expected, "operator checkpoint")
    if state["schema"] != CHECKPOINT_SCHEMA:
        raise OperatorSurfaceError("operator checkpoint schema mismatch")
    _assert_destination(resolved, Path(state["output_root"]))
    if state["state_digest"] != _state_digest(state):
        raise OperatorSurfaceError("operator checkpoint digest mismatch")
    if state["effects_performed"] is not False or state["green"] is not False or state["live"] is not False:
        raise OperatorSurfaceError("operator checkpoint makes an unauthorized effect or activation claim")
    plan_ref = copy.deepcopy(state["plan"])
    canonical = plan_ref.pop("canonical_digest", None)
    plan_path = _validate_ref(plan_ref, "bound plan")
    plan = _load_json(plan_path, "bound plan")
    if canonical != canonical_digest(plan) or plan.get("run_id") != state["run_id"]:
        raise OperatorSurfaceError("bound plan content or run_id drift")
    if (
        Path(plan["output"]["resolved_run_root"]).resolve() != Path(state["output_root"]).resolve()
        or plan.get("wave_set_id") != state["wave_set_id"]
    ):
        raise OperatorSurfaceError("bound plan output root or wave_set_id drift")
    case_path = _validate_ref(state["case"], "bound operator case")
    case = _load_json(case_path, "bound operator case")
    _validate_case(case, state["run_id"])
    if case["case_id"] != state["case_id"]:
        raise OperatorSurfaceError("bound operator case_id drift")
    if state["previous_checkpoint"] is not None:
        _validate_ref(state["previous_checkpoint"], "previous checkpoint")
    if not isinstance(state["evidence"], dict):
        raise OperatorSurfaceError("operator evidence index must be an object")
    for kind, record in state["evidence"].items():
        if kind not in EVIDENCE_KINDS:
            raise OperatorSurfaceError(f"unknown evidence kind in checkpoint: {kind}")
        _exact_keys(record, {"receipt", "artifact", "status", "bindings"}, f"evidence {kind}")
        receipt_path = _validate_ref(record["receipt"], f"evidence receipt {kind}")
        _validate_ref(record["artifact"], f"evidence artifact {kind}")
        if record["status"] != EXPECTED_STATUS[kind]:
            raise OperatorSurfaceError(f"evidence status drift for {kind}")
        receipt = _load_json(receipt_path, f"evidence receipt {kind}")
        _exact_keys(
            receipt,
            {"schema", "run_id", "kind", "status", "artifact", "bindings"},
            f"evidence receipt {kind}",
        )
        if (
            receipt["schema"] != EVIDENCE_SCHEMA
            or receipt["run_id"] != state["run_id"]
            or receipt["kind"] != kind
            or receipt["status"] != record["status"]
            or receipt["artifact"] != record["artifact"]
            or receipt["bindings"] != record["bindings"]
        ):
            raise OperatorSurfaceError(f"evidence receipt and checkpoint disagree for {kind}")
    candidate = state["evidence"].get("CANDIDATE")
    audit = state["evidence"].get("AUDIT")
    registration = state["evidence"].get("REGISTRATION")
    if audit and (
        not candidate
        or audit["bindings"].get("candidate_sha256") != candidate["artifact"]["sha256"]
    ):
        raise OperatorSurfaceError("audit does not bind the exact candidate")
    if registration and (
        not candidate
        or not audit
        or registration["bindings"]
        != {
            "candidate_sha256": candidate["artifact"]["sha256"],
            "audit_sha256": audit["artifact"]["sha256"],
        }
    ):
        raise OperatorSurfaceError("registration does not bind the exact candidate and audit")
    for kind in ("CANDIDATE", "AUDIT", "REGISTRATION"):
        record = state["evidence"].get(kind)
        if record:
            _validate_evidence_semantics(
                kind,
                Path(record["artifact"]["path"]),
                record["bindings"],
            )
    stage, waits = _derive_stage(state["evidence"])
    if state["stage"] != stage or state["waits"] != waits or state["result_ready"] != (stage == "COMPLETE"):
        raise OperatorSurfaceError("operator checkpoint derived stage or waits mismatch")
    return state


def _load_evidence(path: Path, run_id: str, expected_kind: str, existing: dict[str, dict]) -> dict:
    receipt_path = path.expanduser().resolve()
    receipt = _load_json(receipt_path, f"operator evidence {expected_kind}")
    _exact_keys(receipt, {"schema", "run_id", "kind", "status", "artifact", "bindings"}, "operator evidence")
    if receipt["schema"] != EVIDENCE_SCHEMA:
        raise OperatorSurfaceError("operator evidence schema mismatch")
    if receipt["run_id"] != run_id or receipt["kind"] != expected_kind:
        raise OperatorSurfaceError("operator evidence run_id or kind mismatch")
    if expected_kind not in EVIDENCE_KINDS or receipt["status"] != EXPECTED_STATUS[expected_kind]:
        raise OperatorSurfaceError(f"operator evidence status is not accepted for {expected_kind}")
    if not isinstance(receipt["bindings"], dict) or set(receipt["bindings"]) - {"candidate_sha256", "audit_sha256"}:
        raise OperatorSurfaceError("operator evidence bindings contain unsupported keys")
    artifact_path = _validate_ref(receipt["artifact"], f"operator evidence artifact {expected_kind}")
    artifact_ref = _artifact_ref(artifact_path)
    if expected_kind == "AUDIT":
        candidate = existing.get("CANDIDATE")
        if not candidate or receipt["bindings"].get("candidate_sha256") != candidate["artifact"]["sha256"]:
            raise OperatorSurfaceError("audit does not bind the exact candidate")
    if expected_kind == "REGISTRATION":
        candidate = existing.get("CANDIDATE")
        audit = existing.get("AUDIT")
        if not candidate or not audit:
            raise OperatorSurfaceError("registration arrived before candidate and audit")
        if receipt["bindings"] != {
            "candidate_sha256": candidate["artifact"]["sha256"],
            "audit_sha256": audit["artifact"]["sha256"],
        }:
            raise OperatorSurfaceError("registration does not bind the exact candidate and audit")
    _validate_evidence_semantics(expected_kind, artifact_path, receipt["bindings"])
    return {
        "receipt": _artifact_ref(receipt_path),
        "artifact": artifact_ref,
        "status": receipt["status"],
        "bindings": copy.deepcopy(receipt["bindings"]),
    }


def resume_checkpoint(path: Path, additions: list[tuple[str, Path]], destination: Path) -> dict:
    source_path = path.expanduser().resolve()
    state = load_checkpoint(source_path)
    dest = _assert_destination(destination, Path(state["output_root"]))
    evidence = copy.deepcopy(state["evidence"])
    added: list[str] = []
    identical: list[str] = []
    for kind, receipt_path in additions:
        if kind not in EVIDENCE_KINDS:
            raise OperatorSurfaceError(f"unknown evidence kind: {kind}")
        incoming = _load_evidence(receipt_path, state["run_id"], kind, evidence)
        if kind in evidence:
            if evidence[kind] != incoming:
                raise OperatorSurfaceError(f"conflicting duplicate evidence: {kind}")
            identical.append(kind)
            continue
        evidence[kind] = incoming
        _derive_stage(evidence)
        added.append(kind)
    if not added:
        return {
            "state": state,
            "checkpoint": _artifact_ref(source_path),
            "created": False,
            "identical_noop": True,
            "identical_evidence": identical,
        }
    stage, waits = _derive_stage(evidence)
    successor = copy.deepcopy(state)
    successor["previous_checkpoint"] = _artifact_ref(source_path)
    successor["evidence"] = evidence
    successor["stage"] = stage
    successor["waits"] = waits
    successor["result_ready"] = stage == "COMPLETE"
    successor["state_digest"] = _state_digest(successor)
    try:
        written = write_atomic_json_create_once(dest, successor)
    except ReceiptConflict as error:
        raise OperatorSurfaceError(str(error)) from error
    return {
        "state": successor,
        "checkpoint": written,
        "created": written["created"],
        "identical_noop": written["identical_noop"],
        "added_evidence": added,
        "identical_evidence": identical,
    }


def result_projection(path: Path) -> dict:
    state = load_checkpoint(path)
    if state["stage"] != "COMPLETE":
        raise OperatorSurfaceError(f"result unavailable; named waits remain: {state['waits']}")
    candidate_path = _validate_ref(state["evidence"]["CANDIDATE"]["artifact"], "candidate")
    candidate = _load_json(candidate_path, "candidate")
    return {
        "terminal": "B9_RESULT_OPENED_FROM_EXACT_REGISTERED_CANDIDATE",
        "run_id": state["run_id"],
        "case_id": state["case_id"],
        "candidate": state["evidence"]["CANDIDATE"]["artifact"],
        "audit": state["evidence"]["AUDIT"]["artifact"],
        "registration": state["evidence"]["REGISTRATION"]["artifact"],
        "candidate_status": candidate.get("status", EXPECTED_STATUS["CANDIDATE"]),
        "answer": candidate.get("answer"),
        "claims": candidate.get("claims", []),
        "limitations": candidate.get("limitations"),
        "canonical": False,
        "approved": False,
        "green": False,
        "live": False,
    }


def status_projection(path: Path) -> dict:
    state = load_checkpoint(path)
    return {
        "terminal": "B9_OPERATOR_STATUS",
        "run_id": state["run_id"],
        "case_id": state["case_id"],
        "stage": state["stage"],
        "named_waits": state["waits"],
        "evidence_present": [kind for kind in EVIDENCE_KINDS if kind in state["evidence"]],
        "result_ready": state["result_ready"],
        "effects_performed": False,
        "green": False,
        "live": False,
    }
