"""gragctl: the only supported Sector 13 control surface."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from . import PROTOCOL


def _load_and_validate_plan(path: Path) -> dict:
    from .admission import validate_run_plan

    plan = json.loads(path.read_text(encoding="utf-8"))
    schema = Path(__file__).resolve().parents[2] / "schemas/playable-run-plan.v1.schema.json"
    return validate_run_plan(plan, schema)


def command_doctor(args) -> int:
    from .doctor import run_doctor

    report = run_doctor(args.config)
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["status"] == "PASS" else 2


def command_schema(args) -> int:
    from .contracts import sha256_file

    print(
        json.dumps(
            {
                "protocol": PROTOCOL,
                "schema": str(args.schema.resolve()),
                "schema_digest": sha256_file(args.schema),
            },
            indent=2,
            sort_keys=True,
        )
    )
    return 0


def command_run(args) -> int:
    plan = _load_and_validate_plan(args.plan)
    print(
        json.dumps(
            {
                "terminal": "FULL_PLAYABLE_RUNTIME_NOT_ADMITTED_B1_ONLY",
                "run_id": plan["run_id"],
                "plan_status": plan["status"],
                "effects_performed": False,
                "next": (
                    "bind current G0 custody, measured M06 resources, exact task ingress, "
                    "and the remaining B2-B10 successors before runtime invocation"
                ),
            },
            indent=2,
            sort_keys=True,
        )
    )
    return 2


def command_validate_plan(args) -> int:
    from .contracts import canonical_digest

    plan = _load_and_validate_plan(args.plan)
    print(
        json.dumps(
            {
                "terminal": "RUN_PLAN_SCHEMA_VALID_NOT_EXECUTION_AUTHORITY",
                "run_id": plan["run_id"],
                "plan_digest": canonical_digest(plan),
                "effects_performed": False,
            },
            indent=2,
            sort_keys=True,
        )
    )
    return 0


def command_operator_plan(args) -> int:
    from .operator_surface import OperatorSurfaceError, create_plan_checkpoint

    try:
        plan = _load_and_validate_plan(args.plan)
        outcome = create_plan_checkpoint(args.plan, plan, args.case, args.state_dest)
    except (OperatorSurfaceError, OSError, ValueError) as error:
        print(json.dumps({
            "terminal": "B9_OPERATOR_PLAN_BLOCKED",
            "error": str(error),
            "checkpoint_written": False,
            "green": False,
            "live": False,
        }, indent=2, sort_keys=True))
        return 2
    state = outcome["state"]
    print(json.dumps({
        "terminal": "B9_OPERATOR_PLAN_READY_NOT_EXECUTION_AUTHORITY",
        "run_id": state["run_id"],
        "stage": state["stage"],
        "named_waits": state["waits"],
        "checkpoint": outcome["checkpoint"],
        "effects_performed": False,
        "green": False,
        "live": False,
    }, indent=2, sort_keys=True))
    return 0


def command_operator_status(args) -> int:
    from .operator_surface import OperatorSurfaceError, status_projection

    try:
        report = status_projection(args.state)
    except (OperatorSurfaceError, OSError, ValueError) as error:
        print(json.dumps({
            "terminal": "B9_OPERATOR_STATUS_BLOCKED",
            "error": str(error),
            "green": False,
            "live": False,
        }, indent=2, sort_keys=True))
        return 2
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


def _parse_evidence_arguments(values: list[str]) -> list[tuple[str, Path]]:
    parsed = []
    for value in values:
        if "=" not in value:
            raise ValueError("evidence must use KIND=/absolute/path.json")
        kind, path = value.split("=", 1)
        if not kind or not path:
            raise ValueError("evidence must use KIND=/absolute/path.json")
        parsed.append((kind, Path(path)))
    return parsed


def command_operator_resume(args) -> int:
    from .operator_surface import OperatorSurfaceError, resume_checkpoint

    try:
        additions = _parse_evidence_arguments(args.evidence)
        outcome = resume_checkpoint(args.state, additions, args.state_dest)
    except (OperatorSurfaceError, OSError, ValueError) as error:
        print(json.dumps({
            "terminal": "B9_OPERATOR_RESUME_BLOCKED",
            "error": str(error),
            "checkpoint_written": False,
            "green": False,
            "live": False,
        }, indent=2, sort_keys=True))
        return 2
    state = outcome["state"]
    print(json.dumps({
        "terminal": "B9_OPERATOR_RESUMED" if not outcome["identical_noop"] else "B9_OPERATOR_IDENTICAL_DUPLICATE_NOOP",
        "run_id": state["run_id"],
        "stage": state["stage"],
        "named_waits": state["waits"],
        "checkpoint": outcome["checkpoint"],
        "identical_noop": outcome["identical_noop"],
        "added_evidence": outcome.get("added_evidence", []),
        "identical_evidence": outcome.get("identical_evidence", []),
        "effects_performed": False,
        "green": False,
        "live": False,
    }, indent=2, sort_keys=True))
    return 0


def command_operator_result(args) -> int:
    from .operator_surface import OperatorSurfaceError, result_projection

    try:
        report = result_projection(args.state)
    except (OperatorSurfaceError, OSError, ValueError) as error:
        print(json.dumps({
            "terminal": "B9_OPERATOR_RESULT_BLOCKED",
            "error": str(error),
            "green": False,
            "live": False,
        }, indent=2, sort_keys=True))
        return 2
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


def command_export_rase(args) -> int:
    from .export import (
        ExportError,
        assert_lawful_rase_export_dest,
        measure_five_class_nodes,
        neo4j_password,
        write_exported_snapshot,
    )
    from .graph_store import GraphStoreError, Neo4jTruthEngine
    from .settings import load_settings
    from .write_boundary import StoreWriteBoundary, WriteBoundaryError, WriteIntent
    from .contracts import canonical_digest, sha256_file

    settings = load_settings(args.config)
    dest = args.dest.expanduser()
    if not dest.is_absolute():
        dest = (Path(settings["paths"]["project_root"]) / dest).resolve()
    try:
        route = assert_lawful_rase_export_dest(dest)
    except (ExportError, WriteBoundaryError, KeyError, OSError, ValueError) as error:
        print(json.dumps({"terminal": "EXPORT_DEST_UNLAWFUL", "error": str(error)}, indent=2))
        return 2
    engine = Neo4jTruthEngine(
        settings["neo4j"]["uri"],
        settings["neo4j"]["username"],
        neo4j_password(settings),
        settings["neo4j"].get("database", "neo4j"),
    )
    try:
        snapshot = engine.export_snapshot(args.snapshot_id)
    except GraphStoreError as error:
        print(
            json.dumps(
                {
                    "terminal": "EXPORT_SNAPSHOT_NOT_FOUND_OR_UNREADABLE",
                    "error": str(error),
                    "dest_named": route,
                    "dest_written": False,
                },
                indent=2,
                sort_keys=True,
            )
        )
        return 2
    except Exception as error:
        print(
            json.dumps(
                {
                    "terminal": "EXPORT_NEO4J_UNREACHABLE",
                    "error": str(error),
                    "dest_named": route,
                    "dest_written": False,
                    "did_not_start_daemon": True,
                },
                indent=2,
                sort_keys=True,
            )
        )
        return 2
    finally:
        engine.close()
    measure = measure_five_class_nodes(snapshot)
    require_five = not args.allow_incomplete
    try:
        plan = json.loads(args.write_plan.read_text(encoding="utf-8"))
        if plan.get("schema") != "agng.sector13.b3-store-write-plan.v1":
            raise ExportError("B3 write plan schema mismatch")
        if plan.get("run_id") != route["run_id"]:
            raise ExportError("B3 write plan run_id differs from export route")
        snapshot_sha256 = canonical_digest(snapshot)
        if plan.get("snapshot_sha256") != snapshot_sha256:
            raise ExportError("B3 write plan snapshot digest mismatch")

        currentness_path = Path(plan["currentness"]["path"])
        currentness_sha256 = plan["currentness"]["sha256"]

        def currentness_probe() -> dict:
            if sha256_file(currentness_path) != currentness_sha256:
                raise ExportError("G0 currentness proof digest drift")
            proof = json.loads(currentness_path.read_text(encoding="utf-8"))
            return {
                "root": proof.get("root") or proof.get("caller_root"),
                "current_at_audit_time": proof.get("current_at_audit_time")
                if "current_at_audit_time" in proof
                else proof.get("G0_current_at_audit_time"),
                "proof_sha256": currentness_sha256,
                "path": str(currentness_path),
                "observed_at_utc": proof.get("observed_at_utc")
                or proof.get("observedAtUtc")
                or proof.get("issuedAtUtc"),
            }

        boundary = StoreWriteBoundary(
            run_id=plan["run_id"],
            playable_bind_sha256=plan["playable_bind_sha256"],
            lease_path=Path(plan["writer_lease"]["path"]),
            lease_sha256=plan["writer_lease"]["sha256"],
            custody_path=Path(plan["custody_bind"]["path"]),
            custody_sha256=plan["custody_bind"]["sha256"],
            owner_authorization_path=Path(plan["owner_authorization"]["path"]),
            owner_authorization_sha256=plan["owner_authorization"]["sha256"],
            currentness_probe=currentness_probe,
            consumption_root=Path(plan["consumption_root"]),
        )
        intent = WriteIntent(
            effect="EXPORT_GRAPH",
            support_seat="MINI/G0",
            target_id=f"export:{dest.resolve()}",
            input_sha256=snapshot_sha256,
            snapshot_sha256=snapshot_sha256,
        )
        existing_digest = None
        if dest.exists():
            existing_digest = canonical_digest(
                json.loads(dest.read_text(encoding="utf-8"))
            )
        authorizations = boundary.authorize_batch(
            [intent], destination_probes={intent.target_id: lambda: existing_digest}
        )
        if not authorizations:
            payload = {
                "terminal": "EXPORT_IDENTICAL_ALREADY_PRESENT_NO_WRITE",
                "dest_written": False,
                "identical_noop": True,
                "file_sha256": sha256_file(dest),
                "measure": measure,
                "route": route,
                "not_a_feed_bind": True,
            }
            print(json.dumps(payload, indent=2, sort_keys=True))
            return 0 if measure["five_on_nodes"] else 2
        authorization = authorizations[intent.effect_id]
        written = write_exported_snapshot(
            dest,
            snapshot,
            require_five_class=require_five,
            authorization=authorization,
        )
        terminal = "EXPORT_WRITTEN_FIVE_CLASS" if measure["five_on_nodes"] else "EXPORT_WRITTEN_INCOMPLETE"
        payload = {
            "terminal": terminal,
            "dest_written": True,
            "file_sha256": written["file_sha256"],
            "admitted_digest": snapshot.get("admitted_digest"),
            "measure": measure,
            "route": route,
            "not_a_feed_bind": True,
        }
        print(json.dumps(payload, indent=2, sort_keys=True))
        return 0 if measure["five_on_nodes"] else 2
    except (ExportError, WriteBoundaryError, KeyError, OSError, ValueError) as error:
        payload = {
            "terminal": "EXPORT_RECONSTRUCTED_FIVE_CLASS_MISS_DEST_NOT_WRITTEN",
            "dest_written": False,
            "error": str(error),
            "admitted_digest": snapshot.get("admitted_digest"),
            "measure": measure,
            "route": route,
            "not_a_feed_bind": True,
            "next": "new closed S13 RASe wave that already carries five classes on nodes[]; do not invent",
        }
        print(json.dumps(payload, indent=2, sort_keys=True))
        return 2


def command_project_source_backed(args) -> int:
    from .source_projection import (
        SourceProjectionError,
        load_projection_request,
        project_source_backed,
        write_projection_result_create_once,
    )

    try:
        request = load_projection_request(
            args.request,
            expected_sha256=args.request_sha256,
            project_root=args.project_root,
        )
        result = project_source_backed(request, project_root=args.project_root)
        written = write_projection_result_create_once(
            result,
            destination=args.dest,
            request=request,
            project_root=args.project_root,
        )
    except SourceProjectionError as error:
        print(
            json.dumps(
                {
                    "terminal": "B2_SOURCE_BACKED_PROJECTION_BLOCKED",
                    "error": str(error),
                    "dest_written": False,
                    "green": False,
                    "live": False,
                },
                indent=2,
                sort_keys=True,
            )
        )
        return 2
    print(json.dumps(written, indent=2, sort_keys=True))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="gragctl")
    parser.add_argument("--config", type=Path, required=True)
    subparsers = parser.add_subparsers(dest="command", required=True)

    doctor = subparsers.add_parser("doctor")
    doctor.set_defaults(function=command_doctor)

    schema = subparsers.add_parser("schema-digest")
    schema.add_argument("--schema", type=Path, required=True)
    schema.set_defaults(function=command_schema)

    run = subparsers.add_parser("run")
    run.add_argument("--request", type=Path, required=True)
    run.add_argument("--plan", type=Path, required=True)
    run.set_defaults(function=command_run)

    validate_plan = subparsers.add_parser("validate-plan")
    validate_plan.add_argument("--plan", type=Path, required=True)
    validate_plan.set_defaults(function=command_validate_plan)

    operator_plan = subparsers.add_parser("plan")
    operator_plan.add_argument("--plan", type=Path, required=True)
    operator_plan.add_argument("--case", type=Path, required=True)
    operator_plan.add_argument("--state-dest", type=Path, required=True)
    operator_plan.set_defaults(function=command_operator_plan)

    operator_status = subparsers.add_parser("status")
    operator_status.add_argument("--state", type=Path, required=True)
    operator_status.set_defaults(function=command_operator_status)

    operator_resume = subparsers.add_parser("resume")
    operator_resume.add_argument("--state", type=Path, required=True)
    operator_resume.add_argument("--state-dest", type=Path, required=True)
    operator_resume.add_argument(
        "--evidence",
        action="append",
        required=True,
        help="create-once evidence descriptor as KIND=/absolute/path.json; repeat as needed",
    )
    operator_resume.set_defaults(function=command_operator_resume)

    operator_result = subparsers.add_parser("result")
    operator_result.add_argument("--state", type=Path, required=True)
    operator_result.set_defaults(function=command_operator_result)

    export_rase = subparsers.add_parser("export-rase")
    export_rase.add_argument("--snapshot-id", required=True)
    export_rase.add_argument("--dest", type=Path, required=True)
    export_rase.add_argument(
        "--write-plan",
        type=Path,
        required=True,
        help="exact B3 custody/write plan used to mint the process-local capability",
    )
    export_rase.add_argument(
        "--allow-incomplete",
        action="store_true",
        help="write dest even if nodes[] miss a wanted class (default: refuse write)",
    )
    export_rase.set_defaults(function=command_export_rase)

    source_projection = subparsers.add_parser("project-source-backed")
    source_projection.add_argument("--project-root", type=Path, required=True)
    source_projection.add_argument("--request", type=Path, required=True)
    source_projection.add_argument("--request-sha256", required=True)
    source_projection.add_argument("--dest", type=Path, required=True)
    source_projection.set_defaults(function=command_project_source_backed)
    return parser


def main() -> int:
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == "b4-proof":
        from .b4_execution import main as b4_main
        del sys.argv[1]
        return b4_main()
    args = build_parser().parse_args()
    return args.function(args)


if __name__ == "__main__":
    raise SystemExit(main())
