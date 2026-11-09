"""Constitutional component health and authority doctor."""

from __future__ import annotations

import importlib.metadata
import json
import socket
import urllib.request
from pathlib import Path

from .settings import load_settings


REQUIRED_DISTRIBUTIONS = {
    "pydantic",
    "linkml",
    "langgraph",
    "langgraph-checkpoint-sqlite",
    "llama-index-core",
    "llama-index-graph-stores-neo4j",
    "neo4j",
    "lancedb",
    "mlx",
    "pyspark",
    "delta-spark",
}


def run_doctor(config_path: Path) -> dict:
    checks = []
    try:
        settings = load_settings(config_path)
        checks.append({"id": "SETTINGS", "status": "PASS"})
    except Exception as error:
        return {"status": "FAIL", "checks": [{"id": "SETTINGS", "status": "FAIL", "error": str(error)}]}

    for distribution in sorted(REQUIRED_DISTRIBUTIONS):
        try:
            version = importlib.metadata.version(distribution)
            checks.append({"id": f"PYTHON_{distribution}", "status": "PASS", "version": version})
        except importlib.metadata.PackageNotFoundError:
            checks.append({"id": f"PYTHON_{distribution}", "status": "FAIL"})

    try:
        with urllib.request.urlopen(settings["ollama"]["base_url"] + "/api/tags", timeout=3) as response:
            payload = json.loads(response.read().decode("utf-8"))
        checks.append({"id": "OLLAMA_LOOPBACK", "status": "PASS", "models": len(payload.get("models", []))})
    except Exception as error:
        checks.append({"id": "OLLAMA_LOOPBACK", "status": "FAIL", "error": str(error)})

    try:
        host = settings["neo4j"]["uri"].split("://", 1)[1].split(":", 1)[0]
        port = int(settings["neo4j"]["uri"].rsplit(":", 1)[1])
        with socket.create_connection((host, port), timeout=3):
            pass
        checks.append({"id": "NEO4J_LOOPBACK", "status": "PASS"})
    except Exception as error:
        checks.append({"id": "NEO4J_LOOPBACK", "status": "FAIL", "error": str(error)})

    status = "PASS" if all(item["status"] == "PASS" for item in checks) else "FAIL"
    return {"status": status, "checks": checks}
