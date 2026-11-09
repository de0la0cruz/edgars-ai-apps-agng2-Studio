"""LlamaIndex constitutional abstraction over prevalidated graph records."""

from __future__ import annotations

from typing import Any, Sequence

from .contracts import validate_edge


class AbstractionError(RuntimeError):
    pass


class _NoLLMPathExtract:
    """Truthy stand-in so PropertyGraphIndex does not default to the OpenAI LLM path extractor.

    LlamaIndex uses `kg_extractors or [the default LLM path extractor]`, so an empty
    list is treated as missing. This transform is a no-op and keeps LLM extraction off.
    """

    def __call__(self, nodes: Sequence[Any], **kwargs: Any) -> Sequence[Any]:
        return nodes

    async def acall(self, nodes: Sequence[Any], **kwargs: Any) -> Sequence[Any]:
        return nodes


class LlamaIndexAbstraction:
    """No LLM path extraction is allowed; only typed records cross this plane."""

    def __init__(
        self,
        uri: str,
        username: str,
        password: str,
        embed_model,
        database: str = "neo4j",
    ):
        from llama_index.graph_stores.neo4j import Neo4jPropertyGraphStore
        from llama_index.core import PropertyGraphIndex

        self.store = Neo4jPropertyGraphStore(
            username=username,
            password=password,
            url=uri,
            database=database,
        )
        # kg_extractors must be truthy (non-empty) or LlamaIndex installs its default OpenAI path extractor.
        self.index = PropertyGraphIndex.from_existing(
            property_graph_store=self.store,
            embed_model=embed_model,
            kg_extractors=[_NoLLMPathExtract()],
            llm=None,
        )

    def stage_typed_records(self, nodes: list[dict], edges: list[dict]) -> dict:
        from llama_index.core.graph_stores.types import EntityNode, Relation

        for edge in edges:
            validate_edge(edge)
        graph_nodes = [
            EntityNode(
                name=node["id"],
                label=node["kind"],
                properties={
                    "evidence_class": node["evidence_class"],
                    "content_digest": node["content_digest"],
                    "snapshot_id": node["snapshot_id"],
                    "admission_status": "STAGED",
                },
            )
            for node in nodes
        ]
        relations = [
            Relation(
                label=edge["edge_kind"],
                source_id=edge["source_node_id"],
                target_id=edge["target_node_id"],
                properties={
                    "id": edge["id"],
                    "evidence_class": edge["evidence_class"],
                    "content_digest": edge["content_digest"],
                    "admission_status": "STAGED",
                },
            )
            for edge in edges
        ]
        self.store.upsert_nodes(graph_nodes)
        self.store.upsert_relations(relations)
        return {
            "staged_nodes": len(graph_nodes),
            "staged_edges": len(relations),
            "llm_path_extraction": "DISABLED",
            "apoc": "PRESENT_OR_STORE_PATH",
        }

    def custom_retrieve(self, query_vector: list[float], limit: int) -> list:
        return self.store.vector_query(query_vector, similarity_top_k=limit)
