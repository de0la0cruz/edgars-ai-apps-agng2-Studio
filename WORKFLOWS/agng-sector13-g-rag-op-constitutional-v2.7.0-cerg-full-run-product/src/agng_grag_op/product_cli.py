"""Command face for the CERG-R(ASe)LDLOMLAN product."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .product import (
    ProductError,
    advance,
    face_board,
    latest_checkpoint,
    run,
    verify_activation,
    verify_state_root,
)
from .operator_surface import result_projection, status_projection
from .cli import command_export_rase


def _activation(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--activation-record", type=Path, required=True)
    parser.add_argument("--activation-sha256", required=True)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="cergctl", description="CERG-R(ASe)LDLOMLAN full-run product face")
    subparsers = parser.add_subparsers(dest="command", required=True)

    subparsers.add_parser("face")

    doctor = subparsers.add_parser("doctor")
    _activation(doctor)

    execute = subparsers.add_parser("run")
    _activation(execute)
    execute.add_argument("--generation-root", type=Path, required=True)
    execute.add_argument("--plan", type=Path, required=True)
    execute.add_argument("--case", type=Path, required=True)
    execute.add_argument("--state-root", type=Path)
    execute.add_argument("--evidence-root", type=Path)

    status = subparsers.add_parser("status")
    _activation(status)
    status.add_argument("--generation-root", type=Path, required=True)
    status.add_argument("--state-root", type=Path, required=True)

    resume = subparsers.add_parser("resume")
    _activation(resume)
    resume.add_argument("--generation-root", type=Path, required=True)
    resume.add_argument("--state-root", type=Path, required=True)
    resume.add_argument("--evidence-root", type=Path, required=True)

    result = subparsers.add_parser("result")
    _activation(result)
    result.add_argument("--generation-root", type=Path, required=True)
    result.add_argument("--state-root", type=Path, required=True)

    export = subparsers.add_parser("export")
    _activation(export)
    export.add_argument("--config", type=Path, required=True)
    export.add_argument("--snapshot-id", required=True)
    export.add_argument("--dest", type=Path, required=True)
    export.add_argument("--write-plan", type=Path, required=True)
    export.add_argument("--allow-incomplete", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "face":
            payload = face_board()
        elif args.command == "doctor":
            verified = verify_activation(args.activation_record, args.activation_sha256)
            payload = {
                "terminal": "CERG_PRODUCT_DOCTOR_PASS",
                "product": face_board()["product"],
                "activation": verified["reference"],
                "boot": verified["current_boot"],
            }
        else:
            verify_activation(args.activation_record, args.activation_sha256)
            if args.command == "run":
                payload = run(
                    plan_path=args.plan,
                    case_path=args.case,
                    activation_path=args.activation_record,
                    activation_sha256=args.activation_sha256,
                    generation_root=args.generation_root,
                    state_root=args.state_root,
                    evidence_root=args.evidence_root,
                )
            elif args.command == "status":
                current, _ = verify_state_root(args.state_root, args.generation_root)
                payload = status_projection(current)
            elif args.command == "resume":
                payload = advance(args.state_root, args.evidence_root, args.generation_root)
            elif args.command == "export":
                return command_export_rase(args)
            else:
                current, _ = verify_state_root(args.state_root, args.generation_root)
                payload = result_projection(current)
        print(json.dumps(payload, indent=2, sort_keys=True))
        return 0 if payload.get("terminal") != "CERG_FULL_RUN_WAITING" else 3
    except (ProductError, OSError, ValueError) as error:
        print(json.dumps({
            "terminal": "CERG_PRODUCT_BLOCKED",
            "error": str(error),
            "green": False,
            "live": False,
        }, indent=2, sort_keys=True))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
