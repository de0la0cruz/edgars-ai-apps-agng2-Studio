#!/usr/bin/env python3
"""Discrete Spark job for global resonance and bounded remainder tables."""

from __future__ import annotations

import argparse
import json
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-nodes", type=Path, required=True)
    parser.add_argument("--input-edges", type=Path, required=True)
    parser.add_argument("--covered-ids", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--master", default="local[2]")
    args = parser.parse_args()

    if not args.master.startswith("local["):
        raise SystemExit("constitutional Spark execution must be bounded local mode")

    from agng_grag_op.catalysis import (
        SparkBudget,
        compute_remainder,
        make_spark_session,
        weighted_resonance,
    )

    nodes = json.loads(args.input_nodes.read_text(encoding="utf-8"))
    edges = json.loads(args.input_edges.read_text(encoding="utf-8"))
    covered = set(json.loads(args.covered_ids.read_text(encoding="utf-8")))
    spark = make_spark_session(SparkBudget(master=args.master))
    try:
        result = {
            "remainder": compute_remainder(spark, nodes, covered),
            "weighted_resonance": weighted_resonance(spark, edges),
            "evidence_class": "APACHE_SPARK_DERIVATION",
            "authority": "DERIVED_NONCANONICAL",
        }
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(result, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
    finally:
        spark.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
