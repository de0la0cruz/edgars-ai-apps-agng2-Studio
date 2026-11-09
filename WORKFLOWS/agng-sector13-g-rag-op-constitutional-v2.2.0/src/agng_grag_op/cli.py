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

    settings = load_settings(args.config)
    dest = args.dest.expanduser()
    if not dest.is_absolute():
        dest = (Path(settings["paths"]["project_root"]) / dest).resolve()
    try:
        route = assert_lawful_rase_export_dest(dest)
    except ExportError as error:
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
        written = write_exported_snapshot(dest, snapshot, require_five_class=require_five)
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
    except ExportError as error:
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

    export_rase = subparsers.add_parser("export-rase")
    export_rase.add_argument("--snapshot-id", required=True)
    export_rase.add_argument("--dest", type=Path, required=True)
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
    args = build_parser().parse_args()
    return args.function(args)


if __name__ == "__main__":
    raise SystemExit(main())
