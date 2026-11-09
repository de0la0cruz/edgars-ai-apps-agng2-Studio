"""Embedded LanceDB constitutional vector cache."""

from __future__ import annotations

from pathlib import Path

from .contracts import assert_digest, canonical_digest
from .write_boundary import StoreWriteAuthorization, assert_store_write_authorization


class VectorCacheError(RuntimeError):
    pass


class LanceVectorCache:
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

    def rebuild(
        self,
        rows: list[dict],
        *,
        snapshot_sha256: str,
        authorization: StoreWriteAuthorization,
    ) -> dict:
        assert_digest(snapshot_sha256, "snapshot_sha256")
        for row in rows:
            if row["model_digest"] != self.model_digest:
                raise VectorCacheError("mixed embedding model identity")
            if len(row["vector"]) != self.dimension:
                raise VectorCacheError("vector dimension drift")
        rows_digest = canonical_digest(rows)
        table_name = f"rase_resonance_{snapshot_sha256[:16]}_{self.model_digest[:16]}"
        assert_store_write_authorization(
            authorization,
            effect="BUILD_VECTOR_CACHE",
            target_id=f"lance:snapshot:{snapshot_sha256}",
            input_sha256=rows_digest,
            snapshot_sha256=snapshot_sha256,
        )
        table = self.db.create_table(table_name, data=rows, mode="overwrite")
        return {
            "table": table_name,
            "rows": table.count_rows(),
            "model_digest": self.model_digest,
            "dimension": self.dimension,
            "authority": "REBUILDABLE_CACHE_ONLY",
        }

    def query(
        self, vector: list[float], *, snapshot_sha256: str, limit: int = 24
    ) -> list[dict]:
        if len(vector) != self.dimension:
            raise VectorCacheError("query dimension drift")
        assert_digest(snapshot_sha256, "snapshot_sha256")
        table_name = f"rase_resonance_{snapshot_sha256[:16]}_{self.model_digest[:16]}"
        table = self.db.open_table(table_name)
        return (
            table.search(vector)
            .where(f"model_digest = '{self.model_digest}'", prefilter=True)
            .limit(limit)
            .to_list()
        )
