"""RASe export: admitted Neo4j snapshot → lawful witness JSON.

Admit stays ADMITTED_TYPED_GRAPH_STATE_ONLY. This verb is the missing
product write. It reconstructs stored nodes/edges. It does not invent
evidence_class values and does not treat graph admission as a feed bind.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

from .contracts import sha256_file
from .receipts import write_atomic_json


WANTED_S13B_CLASSES = frozenset(
    {
        "REGISTRY_LEXICAL",
        "EXCHANGE_OCCURRENCE",
        "ASTSP_STRUCTURAL",
        "SSE_RESONANCE_HYPOTHESIS",
        "RASE_SPARK_PROPOSAL",
    }
)

# integration-modes.v1.json routes.witness under routing_root
# GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/
WITNESS_ROUTE_RE = re.compile(
    r"(?:/GENERATIONS/RLDLOMLAN"
    r"|/GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE)"
    r"/(?P<wave>[^/]+)/(?P<run>[^/]+)/01-rase-export/sector-13b-witness/"
    r"(?P<name>[^/]+)\.json$"
)

FORBIDDEN_DEST_MARKERS = (
    "/examples/",
    "/.sector12/generations",
    "/S12A_RASe",
    "/isolated-profiles/",
    "/001233Z",
    "/184234Z",
    "/TYPED_INSUFFICIENCY",
    "/agng-sector13b-corpus-epistemics-resource-governance",
)

REFUSED_WAVE_OR_RUN = frozenset({"00-control", ".", "..", ""})


class ExportError(RuntimeError):
    pass


def measure_five_class_nodes(snapshot: dict) -> dict:
    nodes = snapshot.get("nodes") if isinstance(snapshot, dict) else None
    if not isinstance(nodes, list):
        nodes = []
    have = {
        node.get("evidence_class")
        for node in nodes
        if isinstance(node, dict) and node.get("evidence_class")
    }
    missing = sorted(WANTED_S13B_CLASSES - have)
    return {
        "node_count": len(nodes),
        "node_classes": sorted(have),
        "wanted": sorted(WANTED_S13B_CLASSES),
        "missing": missing,
        "five_on_nodes": not missing,
        "edges_do_not_count": True,
    }


def assert_lawful_rase_export_dest(dest: Path) -> dict:
    resolved = dest.expanduser()
    if not resolved.is_absolute():
        raise ExportError("export dest must be an absolute path")
    posix = resolved.as_posix()
    hits = [marker for marker in FORBIDDEN_DEST_MARKERS if marker in posix]
    if hits:
        raise ExportError(f"export dest hits forbid list: {hits}")
    match = WITNESS_ROUTE_RE.search(posix)
    if match is None:
        raise ExportError(
            "export dest is not the named witness route "
            "GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/"
            "01-rase-export/sector-13b-witness/<name>.json"
        )
    wave = match.group("wave")
    run = match.group("run")
    if wave in REFUSED_WAVE_OR_RUN or run in REFUSED_WAVE_OR_RUN:
        raise ExportError("export dest wave-set-id/run-id is not a closed-wave pair")
    if resolved.name == "LIVE" or posix.rstrip("/").endswith("/LIVE"):
        raise ExportError("LIVE root is not a witness dest")
    return {
        "dest": posix,
        "wave_set_id": wave,
        "run_id": run,
        "name": match.group("name"),
        "route": "01-rase-export/sector-13b-witness/",
    }


def write_exported_snapshot(dest: Path, snapshot: dict, *, require_five_class: bool) -> dict:
    route = assert_lawful_rase_export_dest(dest)
    measure = measure_five_class_nodes(snapshot)
    if require_five_class and not measure["five_on_nodes"]:
        raise ExportError(
            "five-class miss on nodes[]; dest not written: " + ",".join(measure["missing"])
        )
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        raise ExportError(f"export dest already exists (create-once): {dest}")
    written = write_atomic_json(dest, snapshot)
    return {
        **route,
        **written,
        "file_sha256": sha256_file(dest),
        "measure": measure,
        "require_five_class": require_five_class,
        "dest_written": True,
    }


def neo4j_password(settings: dict) -> str:
    key = settings["neo4j"]["password_env"]
    value = os.environ.get(key)
    if not value:
        raise ExportError(f"required secret environment variable is absent: {key}")
    return value
