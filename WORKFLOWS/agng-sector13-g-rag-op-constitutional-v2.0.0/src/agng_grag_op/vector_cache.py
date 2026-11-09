"""Embedded LanceDB constitutional vector cache."""

from __future__ import annotations

from pathlib import Path

from .contracts import assert_digest


class VectorCacheError(RuntimeError):
    pass


class LanceVectorCache:
    TABLE = "rase_resonance"

    def __init__(self, root: Path, model_digest: str, dimension: int):
        assert_digest(model_digest, "model_digest")
        if not root.is_absolute():
            raise VectorCacheError("LanceDB root must be absolute")
        if dimension < 1:
            raise VectorCacheError("dimension must be positive")
        import lancedb

        self.root = root
        self.model_digest = model_digest
        self.dimension = dimension
        self.db = lancedb.connect(str(root))

    def rebuild(self, rows: list[dict]) -> dict:
        for row in rows:
            if row["model_digest"] != self.model_digest:
                raise VectorCacheError("mixed embedding model identity")
            if len(row["vector"]) != self.dimension:
                raise VectorCacheError("vector dimension drift")
        table = self.db.create_table(self.TABLE, data=rows, mode="overwrite")
        return {
            "table": self.TABLE,
            "rows": table.count_rows(),
            "model_digest": self.model_digest,
            "dimension": self.dimension,
            "authority": "REBUILDABLE_CACHE_ONLY",
        }

    def query(self, vector: list[float], limit: int = 24) -> list[dict]:
        if len(vector) != self.dimension:
            raise VectorCacheError("query dimension drift")
        table = self.db.open_table(self.TABLE)
        return (
            table.search(vector)
            .where(f"model_digest = '{self.model_digest}'", prefilter=True)
            .limit(limit)
            .to_list()
        )
