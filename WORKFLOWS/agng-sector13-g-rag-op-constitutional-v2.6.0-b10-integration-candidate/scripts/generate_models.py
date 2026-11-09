#!/usr/bin/env python3
"""Generate Pydantic domain models from the constitutional LinkML schema."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--schema", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--receipt", type=Path, required=True)
    args = parser.parse_args()

    from linkml.generators.pydanticgen import PydanticGenerator

    schema_bytes = args.schema.read_bytes()
    generated = PydanticGenerator(str(args.schema)).serialize()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(generated, encoding="utf-8")
    receipt = {
        "documentClass": "LINKML_PYDANTIC_GENERATION_RECEIPT",
        "schemaDigest": hashlib.sha256(schema_bytes).hexdigest(),
        "outputDigest": hashlib.sha256(generated.encode("utf-8")).hexdigest(),
        "schema": str(args.schema.resolve()),
        "output": str(args.output.resolve()),
    }
    args.receipt.write_text(
        json.dumps(receipt, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
