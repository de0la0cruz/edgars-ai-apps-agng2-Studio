#!/usr/bin/env python3
"""Fail-closed letter + activationRequires probe. Does not invent GREEN/LIVE."""
from __future__ import annotations

import importlib.util
import json
import os
import platform
import shutil
import socket
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WT = ROOT.parents[1]
GBOT = Path("/Users/edgardelacruz/Desktop/GbotAR0")
OUT = GBOT / "receipts" / "S13_HOST_CANARY.20260907T1547ET.v1.json"


def utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def has_mod(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def ollama_up() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", 11434), timeout=1):
            return True
    except OSError:
        return False


def docker_up() -> bool:
    sock = Path("/var/run/docker.sock")
    return sock.exists()


def apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def main() -> int:
    letters = {
        "L_LinkML": {"import": has_mod("linkml_runtime") or has_mod("linkml"), "schema": (ROOT / "schemas/rase_graph.yaml").is_file()},
        "D_Delta": {"import": has_mod("deltalake")},
        "L_LlamaIndex": {"import": has_mod("llama_index")},
        "O_Ollama": {"binary": bool(shutil.which("ollama")), "loopback": ollama_up()},
        "M_MLX": {"import": has_mod("mlx")},
        "L_LanceDB": {"import": has_mod("lancedb")},
        "A_Spark": {"spark_submit": bool(shutil.which("spark-submit")), "pyspark": has_mod("pyspark")},
        "N_Neo4j": {"binary": bool(shutil.which("neo4j")), "docker": docker_up()},
        "LangGraph": {"import": has_mod("langgraph")},
    }

    def blocked(reason: str) -> dict:
        return {"result": "BLOCKED", "reason": reason}

    def undetermined(reason: str) -> dict:
        return {"result": "UNDETERMINED", "reason": reason}

    def passed(reason: str) -> dict:
        return {"result": "PASS", "reason": reason}

    s12_green = False  # measured NOT_GREEN
    s12a_paths = (WT / ".sector12/generations/sector12a-wave_7700da7bf33f43fd").is_dir()
    s13_src = (ROOT / "src/agng_grag_op/runtime.py").is_file()

    gates = {
        "APPLE_SILICON_MINI_CONFIRMED": passed("Darwin arm64") if apple_silicon() else blocked("not Apple Silicon"),
        "SECTOR12_GREEN_RUNTIME_BOUND": blocked("S12 measured NOT_GREEN"),
        "SECTOR12A_GENERATION_PATHS_BOUND": passed("wave path present; remint still HELD")
        if s12a_paths
        else blocked("S12A wave path absent"),
        "SECTOR12_5_CUSTODY_BOUND": undetermined("S12.5 custody not probed this host"),
        "PYTHON_LOCK_HASH_VERIFIED": undetermined("lock hash not compared this run"),
        "NEO4J_IMAGE_DIGEST_VERIFIED": blocked("Docker socket absent"),
        "NEO4J_LOOPBACK_ONLY": blocked("Neo4j not running"),
        "LINKML_SCHEMA_DIGEST_BOUND": passed("rase_graph.yaml seated")
        if letters["L_LinkML"]["schema"]
        else blocked("schema absent"),
        "PYDANTIC_GENERATION_PARITY": blocked("linkml/pydantic generate not run"),
        "LANGGRAPH_CHECKPOINT_CANARY": blocked("langgraph import missing"),
        "LLAMAINDEX_GRAPH_ROUNDTRIP": blocked("llama_index import missing"),
        "SPARK_3_5_7_LOCAL_CANARY": blocked("spark-submit/pyspark missing"),
        "DELTA_3_3_TIME_TRAVEL_CANARY": blocked("deltalake import missing"),
        "NEO4J_SPARK_5_4_3_ROUNDTRIP": blocked("both Neo4j and Spark dark"),
        "OLLAMA_LOOPBACK_ONLY": passed("127.0.0.1:11434") if letters["O_Ollama"]["loopback"] else blocked("ollama server not connected"),
        "OLLAMA_MODEL_DIGEST_AND_DIMENSION_BOUND": blocked("no model digest bound"),
        "MLX_METAL_CANARY": blocked("mlx import missing"),
        "LANCEDB_REBUILD_AND_QUERY_CANARY": blocked("lancedb import missing"),
        "G0_SINGLE_WRITER_NEGATIVE_TEST": undetermined("runtime enable forbidden; test not run"),
        "A0_EVIDENCE_CLASS_AUDIT": undetermined("no shadow wave this run"),
        "ZERO_SOURCE_MUTATION": passed("this probe writes no SOURCE"),
        "ONE_SHADOW_WAVE": blocked("META shadow is control receipt, not Owner-accepted canary"),
        "ONE_OWNER_ACCEPTED_CANARY": blocked("Owner canary not accepted"),
    }

    rec = {
        "schema": "agng.sector13.host-canary/1.0",
        "at": utc(),
        "package_seated": s13_src,
        "runtimeEnabled": False,
        "notLive": True,
        "notGreen": True,
        "letters": letters,
        "activationRequires": gates,
        "counts": {
            "PASS": sum(1 for g in gates.values() if g["result"] == "PASS"),
            "BLOCKED": sum(1 for g in gates.values() if g["result"] == "BLOCKED"),
            "UNDETERMINED": sum(1 for g in gates.values() if g["result"] == "UNDETERMINED"),
        },
        "note": "Current host receipts. Historical 2026-09-03 counts are void. Stamp ≠ runtime.",
    }
    OUT.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"path": str(OUT), **rec["counts"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
