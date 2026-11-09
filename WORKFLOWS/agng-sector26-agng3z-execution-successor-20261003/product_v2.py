"""Reusable, fail-closed CERG-R(ASe)LDLOMLAN product controller.

The controller composes the admitted Sector 13 operator surface.  It does not
invent custody, execute another root's work, or turn a transport receipt into
evidence.  A single invocation initializes a run and consumes every exact
evidence descriptor currently available in causal order.  Reinvocation is
idempotent and continues from the newest verified checkpoint.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path
from typing import Callable

from agng_grag_op import PRODUCT_NAME
from agng_grag_op.admission import validate_run_plan
from agng_grag_op.contracts import sha256_file
from operator_v2 import (
    EVIDENCE_KINDS,
    EVIDENCE_SCHEMA,
    OperatorSurfaceError,
    create_plan_checkpoint,
    load_checkpoint,
    result_projection,
    resume_checkpoint,
    status_projection,
)


LIVE_TOKEN = "LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE"
PRODUCT_SCHEMA = "agng.cerg-rase-ldlomlan.product-face.v1"


class ProductError(RuntimeError):
    """The product face could not safely initialize or advance a run."""


def _artifact_ref(path: Path) -> dict:
    resolved = path.expanduser().resolve()
    if not resolved.is_file():
        raise ProductError(f"bound artifact is absent: {resolved}")
    return {
        "path": str(resolved),
        "sha256": sha256_file(resolved),
        "bytes": resolved.stat().st_size,
    }


def host_boot_uuid() -> str:
    """Read the macOS boot UUID without accepting narrated host state."""

    try:
        completed = subprocess.run(
            ["/usr/sbin/sysctl", "-n", "kern.bootsessionuuid"],
            check=True,
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ProductError(f"current boot UUID is unavailable: {error}") from error
    value = completed.stdout.strip().strip("{}").upper()
    if not value:
        raise ProductError("current boot UUID is empty")
    return value


def verify_activation(
    path: Path,
    expected_sha256: str,
    *,
    boot_reader: Callable[[], str] = host_boot_uuid,
) -> dict:
    """Verify the exact registered GREEN/LIVE activation on this boot."""

    reference = _artifact_ref(path)
    if reference["sha256"] != expected_sha256:
        raise ProductError(
            "activation digest mismatch: "
            f"expected={expected_sha256} observed={reference['sha256']}"
        )
    try:
        record = json.loads(Path(reference["path"]).read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise ProductError(f"activation record is unreadable JSON: {error}") from error
    predicates = {
        "token": record.get("token") == LIVE_TOKEN,
        "status": record.get("status") == "ACTIVATION_REGISTERED",
        "all23GatesPass": record.get("all23GatesPass") is True,
        "rootAuditPass": record.get("rootAuditPass") is True,
        "activationRegistrationComplete": record.get("activationRegistrationComplete") is True,
        "green": record.get("green") is True,
        "live": record.get("live") is True,
        "greenTokenMinted": record.get("greenTokenMinted") is True,
        "path1Hold": record.get("path1Hold") is False,
    }
    failed = sorted(name for name, passed in predicates.items() if not passed)
    if failed:
        raise ProductError(f"activation predicates failed: {failed}")
    current_boot = boot_reader()
    if record.get("boot", "").upper() != current_boot.upper():
        raise ProductError(
            f"activation boot is stale: activation={record.get('boot')} current={current_boot}"
        )
    return {"reference": reference, "record": record, "current_boot": current_boot}


def face_board() -> dict:
    """Return the stable product command board."""

    return {
        "schema": PRODUCT_SCHEMA,
        "product": PRODUCT_NAME,
        "commands": [
            {"command": "face", "effect": "READ_ONLY", "purpose": "show this command board"},
            {"command": "doctor", "effect": "READ_ONLY", "purpose": "verify exact activation and boot"},
            {"command": "run", "effect": "CREATE_ONCE_CONTROL", "purpose": "initialize or advance one run"},
            {"command": "status", "effect": "READ_ONLY", "purpose": "show the newest exact checkpoint"},
            {"command": "resume", "effect": "CREATE_ONCE_CONTROL", "purpose": "ingest newly arrived exact evidence"},
            {"command": "result", "effect": "READ_ONLY", "purpose": "open the audited registered candidate"},
            {"command": "export", "effect": "G0_GUARDED_WRITE", "purpose": "export an admitted snapshot through gragctl"},
        ],
        "invariants": [
            "SOURCE_AND_REGISTRY_READ_ONLY",
            "EXACT_FROZEN_REVISIONS",
            "ONE_DESIGNATED_AUDITOR",
            "MINI_G0_ONLY_DURABLE_WRITER",
            "RECEIVED_IS_NOT_EXECUTED",
            "NO_CANON_PROMOTION",
        ],
    }


def _inside(path: Path, root: Path, label: str) -> Path:
    resolved = path.expanduser().resolve(strict=False)
    boundary = root.expanduser().resolve(strict=False)
    if resolved == boundary or boundary not in resolved.parents:
        raise ProductError(f"{label} escapes its required root: {resolved}")
    return resolved


def _load_plan(plan_path: Path, schema_path: Path) -> dict:
    try:
        plan = json.loads(plan_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise ProductError(f"run plan is unreadable JSON: {error}") from error
    try:
        return validate_run_plan(plan, schema_path)
    except Exception as error:
        raise ProductError(str(error)) from error


def _checkpoint_paths(state_root: Path) -> list[Path]:
    return sorted(state_root.glob("checkpoint-*.json"))


def latest_checkpoint(state_root: Path) -> Path:
    candidates = _checkpoint_paths(state_root)
    if not candidates:
        raise ProductError(f"no product checkpoint exists beneath {state_root}")
    latest = candidates[-1]
    try:
        load_checkpoint(latest)
    except OperatorSurfaceError as error:
        raise ProductError(str(error)) from error
    return latest


def verify_state_root(state_root: Path, generation_root: Path) -> tuple[Path, dict]:
    """Bind an existing checkpoint chain back to the required GENERATIONS root."""

    current = latest_checkpoint(state_root)
    try:
        state = load_checkpoint(current)
    except OperatorSurfaceError as error:
        raise ProductError(str(error)) from error
    output_root = _inside(Path(state["output_root"]), generation_root, "run output")
    _inside(state_root, output_root, "state root")
    return current, state


def _next_checkpoint(state_root: Path) -> Path:
    candidates = _checkpoint_paths(state_root)
    ordinal = 0 if not candidates else int(candidates[-1].stem.rsplit("-", 1)[1]) + 1
    return state_root / f"checkpoint-{ordinal:03d}.json"


def _discover_evidence(evidence_root: Path, run_id: str) -> dict[str, Path]:
    discovered: dict[str, tuple[Path, str]] = {}
    if not evidence_root.exists():
        return {}
    for path in sorted(evidence_root.glob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError) as error:
            raise ProductError(f"evidence descriptor is unreadable JSON: {path}: {error}") from error
        if payload.get("schema") != EVIDENCE_SCHEMA or payload.get("run_id") != run_id:
            continue
        kind = payload.get("kind")
        if kind not in EVIDENCE_KINDS:
            raise ProductError(f"unknown evidence kind in {path}: {kind}")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if kind in discovered and discovered[kind][1] != digest:
            raise ProductError(f"conflicting evidence descriptors discovered for {kind}")
        discovered[kind] = (path.resolve(), digest)
    return {kind: item[0] for kind, item in discovered.items()}


def advance(
    state_root: Path,
    evidence_root: Path,
    generation_root: Path | None = None,
) -> dict:
    """Apply all currently available descriptors in causal groups."""

    if generation_root is None:
        current = latest_checkpoint(state_root)
    else:
        current, state = verify_state_root(state_root, generation_root)
        _inside(evidence_root, Path(state["output_root"]), "evidence root")
    while True:
        state = load_checkpoint(current)
        if state["stage"] == "COMPLETE":
            break
        discovered = _discover_evidence(evidence_root, state["run_id"])
        additions = [
            (kind, discovered[kind])
            for kind in state["waits"]
            if kind in discovered
        ]
        if not additions:
            break
        destination = _next_checkpoint(state_root)
        try:
            outcome = resume_checkpoint(current, additions, destination)
        except OperatorSurfaceError as error:
            raise ProductError(str(error)) from error
        current = Path(outcome["checkpoint"]["path"])
    report = status_projection(current)
    return {
        **report,
        "terminal": "CERG_FULL_RUN_COMPLETE" if report["result_ready"] else "CERG_FULL_RUN_WAITING",
        "product": PRODUCT_NAME,
        "checkpoint": _artifact_ref(current),
    }


def run(
    *,
    plan_path: Path,
    case_path: Path,
    activation_path: Path,
    activation_sha256: str,
    generation_root: Path,
    state_root: Path | None = None,
    evidence_root: Path | None = None,
    schema_path: Path | None = None,
    boot_reader: Callable[[], str] = host_boot_uuid,
) -> dict:
    """Initialize or continue one distributed full run."""

    activation = verify_activation(
        activation_path,
        activation_sha256,
        boot_reader=boot_reader,
    )
    package_root = Path(__file__).resolve().parents[2]
    effective_schema = schema_path or package_root / "schemas/playable-run-plan.v1.schema.json"
    plan = _load_plan(plan_path.resolve(), effective_schema)
    run_root = Path(plan["output"]["resolved_run_root"]).resolve()
    _inside(run_root, generation_root, "run output")
    effective_state_root = state_root or run_root / "00-control/sector-13b/cerg-face"
    effective_state_root = _inside(effective_state_root, run_root, "state root")
    effective_evidence_root = evidence_root or effective_state_root / "evidence"
    effective_evidence_root = _inside(effective_evidence_root, run_root, "evidence root")
    checkpoints = _checkpoint_paths(effective_state_root)
    if not checkpoints:
        first = _next_checkpoint(effective_state_root)
        try:
            create_plan_checkpoint(plan_path.resolve(), plan, case_path.resolve(), first)
        except OperatorSurfaceError as error:
            raise ProductError(str(error)) from error
    else:
        current, state = verify_state_root(effective_state_root, generation_root)
        expected_plan = _artifact_ref(plan_path)
        expected_case = _artifact_ref(case_path)
        if any(
            state["plan"].get(key) != expected_plan[key]
            for key in ("path", "sha256", "bytes")
        ):
            raise ProductError(
                f"existing run is bound to another plan: {current}"
            )
        if state["case"] != expected_case:
            raise ProductError(
                f"existing run is bound to another operator case: {current}"
            )
    report = advance(effective_state_root, effective_evidence_root, generation_root)
    report["activation"] = activation["reference"]
    report["state_root"] = str(effective_state_root)
    report["evidence_root"] = str(effective_evidence_root)
    if report["result_ready"]:
        report["result"] = result_projection(Path(report["checkpoint"]["path"]))
    return report
