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

from .contracts import canonical_digest, sha256_file
from .receipts import ReceiptConflict, write_atomic_json_create_once
from .write_boundary import StoreWriteAuthorization, assert_store_write_authorization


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


def write_exported_snapshot(
    dest: Path,
    snapshot: dict,
    *,
    require_five_class: bool,
    authorization: StoreWriteAuthorization,
) -> dict:
    route = assert_lawful_rase_export_dest(dest)
    measure = measure_five_class_nodes(snapshot)
    if require_five_class and not measure["five_on_nodes"]:
        raise ExportError(
            "five-class miss on nodes[]; dest not written: " + ",".join(measure["missing"])
        )
    snapshot_digest = canonical_digest(snapshot)
    assert_store_write_authorization(
        authorization,
        effect="EXPORT_GRAPH",
        target_id=f"export:{dest.resolve()}",
        input_sha256=snapshot_digest,
        snapshot_sha256=snapshot_digest,
    )
    try:
        written = write_atomic_json_create_once(dest, snapshot)
    except ReceiptConflict as error:
        conflict = {
            "schema": "agng.sector13.b3-export-conflict-quarantine.v1",
            "documentClass": "S13_B3_EXPORT_CONFLICT_QUARANTINE",
            "run_id": route["run_id"],
            "target": str(dest),
            "incoming_sha256": snapshot_digest,
            "reason": str(error),
            "destOverwritten": False,
            "green": False,
            "live": False,
        }
        conflict_digest = canonical_digest(conflict)
        conflict_path = dest.parent / ".conflicts" / f"{conflict_digest}.json"
        write_atomic_json_create_once(conflict_path, conflict)
        raise ExportError(f"export conflict quarantined: {conflict_path}") from error
    return {
        **route,
        **written,
        "file_sha256": sha256_file(dest),
        "measure": measure,
        "require_five_class": require_five_class,
        "dest_written": written["created"],
        "identical_noop": written["identical_noop"],
        "effect_id": authorization.effect_id,
    }


def neo4j_password(settings: dict) -> str:
    key = settings["neo4j"]["password_env"]
    value = os.environ.get(key)
    if not value:
        raise ExportError(f"required secret environment variable is absent: {key}")
    return value
