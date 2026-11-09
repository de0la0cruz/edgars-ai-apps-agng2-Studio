"""Neo4j constitutional admitted-graph-state gateway."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .contracts import canonical_digest, validate_edge, validate_node


class GraphStoreError(RuntimeError):
    pass


NODE_LABELS = {
    "REGISTRY_ENTRY": "RegistryEntry",
    "EXCHANGE_ENTRY": "ExchangeEntry",
    "SOURCE_REVISION": "SourceRevision",
    "CHUNK": "Chunk",
    "AST_NODE": "AstNode",
    "SSE_OBSERVATION": "SseObservation",
    "RASE_SPARK_CAPSULE": "RaseSparkCapsule",
    "WAVE_ARTIFACT": "WaveArtifact",
    "CLAIM": "Claim",
    "CATALYTIC_CANDIDATE": "CatalyticCandidate",
}

RELATION_TYPES = {
    "REGISTRY_PROJECTS_TO_EXCHANGE",
    "OCCURS_IN",
    "CHUNK_OF",
    "AST_PARENT_OF",
    "STRUCTURES",
    "EXPLICIT_RELATION",
    "SEMANTIC_NEIGHBOR",
    "CITES",
    "DERIVED_FROM",
    "SYNTHESIZES",
    "COUNTERPOINT_TO",
    "REMAINDER_OF",
    "PRODUCED_IN",
    "RELATION_UNKNOWN",
}


@dataclass(frozen=True)
class WriterLease:
    writer: str
    aen_epoch: str
    aen_fence: str
    lease_path: Path
    lease_digest: str

    def assert_g0(self) -> None:
        if self.writer != "MINI/G0":
            raise GraphStoreError("only MINI/G0 may write admitted graph state")
        if not self.lease_path.is_absolute() or not self.lease_path.exists():
            raise GraphStoreError("live absolute writer lease is required")


class Neo4jTruthEngine:
    """The title means admitted graph state, never epistemic or canonical truth."""

    def __init__(self, uri: str, username: str, password: str, database: str = "neo4j"):
        from neo4j import GraphDatabase

        self.driver = GraphDatabase.driver(uri, auth=(username, password))
        self.database = database

    def close(self) -> None:
        self.driver.close()

    def verify_connectivity(self) -> None:
        self.driver.verify_connectivity()

    def migrate(self, statements: list[str], lease: WriterLease) -> None:
        lease.assert_g0()
        with self.driver.session(database=self.database) as session:
            for statement in statements:
                if statement.strip():
                    session.run(statement).consume()

    def admit_snapshot(self, snapshot: dict, lease: WriterLease) -> dict:
        lease.assert_g0()
        nodes = snapshot["nodes"]
        edges = snapshot["edges"]
        for node in nodes:
            validate_node(node)
        for edge in edges:
            validate_edge(edge)
        snapshot_digest = canonical_digest(snapshot)
        with self.driver.session(database=self.database) as session:
            session.execute_write(self._write_snapshot, snapshot, snapshot_digest)
        return {
            "snapshot_id": snapshot["snapshot_id"],
            "snapshot_digest": snapshot_digest,
            "node_count": len(nodes),
            "edge_count": len(edges),
            "writer": lease.writer,
            "aen_epoch": lease.aen_epoch,
            "aen_fence": lease.aen_fence,
            "meaning": "ADMITTED_TYPED_GRAPH_STATE_ONLY",
        }

    @staticmethod
    def _write_snapshot(tx, snapshot: dict, snapshot_digest: str) -> None:
        existing = tx.run(
            "MATCH (s:GraphSnapshot {id: $id}) RETURN s.digest AS digest",
            id=snapshot["snapshot_id"],
        ).single()
        if existing and existing["digest"] != snapshot_digest:
            raise GraphStoreError("immutable snapshot identity collision")
        tx.run(
            """
            MERGE (s:GraphSnapshot {id: $snapshot_id})
            ON CREATE SET s.digest = $digest,
                          s.wave_set_id = $wave_set_id,
                          s.schema_digest = $schema_digest,
                          s.immutable = true
            """,
            snapshot_id=snapshot["snapshot_id"],
            digest=snapshot_digest,
            wave_set_id=snapshot["wave_set_id"],
            schema_digest=snapshot["schema_digest"],
        )
        for node in snapshot["nodes"]:
            label = NODE_LABELS.get(node["kind"])
            if label is None:
                raise GraphStoreError(f"unknown node kind: {node['kind']}")
            tx.run(
                f"""
                MATCH (s:GraphSnapshot {{id: $snapshot_id}})
                MERGE (n:Evidence:`{label}` {{id: $id}})
                ON CREATE SET n += $properties
                MERGE (n)-[:IN_SNAPSHOT]->(s)
                """,
                snapshot_id=snapshot["snapshot_id"],
                id=node["id"],
                properties={key: value for key, value in node.items() if key != "id"},
            )
        for edge in snapshot["edges"]:
            relation_type = edge["edge_kind"]
            if relation_type not in RELATION_TYPES:
                raise GraphStoreError(f"unknown relationship type: {relation_type}")
            tx.run(
                f"""
                MATCH (a:Evidence {{id: $source}}), (b:Evidence {{id: $target}})
                MERGE (a)-[r:`{relation_type}` {{id: $id}}]->(b)
                ON CREATE SET r += $properties
                """,
                source=edge["source_node_id"],
                target=edge["target_node_id"],
                id=edge["id"],
                properties={key: value for key, value in edge.items() if key != "id"},
            )

    def export_snapshot(self, snapshot_id: str) -> dict:
        """Read admitted graph state. Does not invent nodes or evidence_class."""
        with self.driver.session(database=self.database) as session:
            header = session.run(
                """
                MATCH (s:GraphSnapshot {id: $id})
                RETURN s.id AS id, s.digest AS digest, s.wave_set_id AS wave_set_id,
                       s.schema_digest AS schema_digest
                """,
                id=snapshot_id,
            ).single()
            if header is None:
                raise GraphStoreError(f"admitted snapshot not found: {snapshot_id}")
            node_rows = list(
                session.run(
                    """
                    MATCH (n:Evidence)-[:IN_SNAPSHOT]->(s:GraphSnapshot {id: $id})
                    RETURN n
                    """,
                    id=snapshot_id,
                )
            )
            edge_rows = list(
                session.run(
                    """
                    MATCH (a:Evidence)-[r]->(b:Evidence)
                    WHERE (a)-[:IN_SNAPSHOT]->(:GraphSnapshot {id: $id})
                      AND (b)-[:IN_SNAPSHOT]->(:GraphSnapshot {id: $id})
                    RETURN type(r) AS rel_type, properties(r) AS props,
                           a.id AS source_node_id, b.id AS target_node_id
                    """,
                    id=snapshot_id,
                )
            )
        nodes = [_plain_props(row["n"]) for row in node_rows]
        nodes.sort(key=lambda item: str(item.get("id", "")))
        edges = _dedup_edges(edge_rows)
        return {
            "id": header["id"],
            "snapshot_id": header["id"],
            "wave_set_id": header["wave_set_id"],
            "schema_digest": header["schema_digest"],
            "admitted_digest": header["digest"],
            "nodes": nodes,
            "edges": edges,
            "meaning": "ADMITTED_TYPED_GRAPH_STATE_EXPORT_ONLY",
            "not_a_feed_bind": True,
        }

    def cited_subgraph(self, seed_ids: list[str], max_nodes: int) -> dict:
        query = """
        MATCH (seed:Evidence)
        WHERE seed.id IN $seed_ids
        CALL {
          WITH seed
          MATCH path = (seed)-[rels*0..2]-(neighbor:Evidence)
          WHERE all(rel IN rels WHERE type(rel) IN $relation_types)
          RETURN path
          LIMIT $max_nodes
        }
        RETURN path
        """
        with self.driver.session(database=self.database) as session:
            records = list(
                session.run(
                    query,
                    seed_ids=seed_ids,
                    max_nodes=max_nodes,
                    relation_types=sorted(RELATION_TYPES),
                )
            )
        return {"seed_ids": seed_ids, "records": [record.data() for record in records]}


def _plain_props(node) -> dict:
    raw = dict(node)
    raw.pop("labels", None)
    raw.pop("embedding", None)
    return raw


def _dedup_edges(rows: list) -> list[dict]:
    preferred: dict[str, dict] = {}
    for row in rows:
        props = dict(row["props"] or {})
        rel_type = row["rel_type"]
        edge_id = str(props.get("id") or f"{rel_type}:{row['source_node_id']}:{row['target_node_id']}")
        candidate = {
            **props,
            "id": edge_id,
            "source_node_id": row["source_node_id"],
            "target_node_id": row["target_node_id"],
            "edge_kind": props.get("edge_kind") or rel_type,
        }
        existing = preferred.get(edge_id)
        if existing is None:
            preferred[edge_id] = candidate
            continue
        if existing.get("edge_kind") not in RELATION_TYPES and candidate.get("edge_kind") in RELATION_TYPES:
            preferred[edge_id] = candidate
    return [preferred[key] for key in sorted(preferred)]
