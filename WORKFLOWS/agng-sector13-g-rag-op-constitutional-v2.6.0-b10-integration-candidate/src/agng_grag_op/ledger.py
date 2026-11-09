"""Delta Lake constitutional temporal processing ledger."""

from __future__ import annotations

from pathlib import Path

from .contracts import canonical_digest
from .write_boundary import StoreWriteAuthorization, assert_store_write_authorization


class LedgerError(RuntimeError):
    pass


class DeltaLedger:
    def __init__(self, spark, root: Path):
        if not root.is_absolute():
            raise LedgerError("Delta root must be absolute")
        self.spark = spark
        self.root = root

    def _path(self, table: str) -> str:
        if "/" in table or table.startswith("."):
            raise LedgerError("invalid Delta table name")
        return str(self.root / table)

    def append(
        self,
        table: str,
        rows: list[dict],
        *,
        authorization: StoreWriteAuthorization,
        partition_by: list[str] | None = None,
    ) -> dict:
        if not rows:
            raise LedgerError("refusing an empty ledger append")
        rows_digest = canonical_digest(rows)
        if authorization.effect not in {"STAGE_DELTA", "REGISTER_CANDIDATE"}:
            raise LedgerError("authorization is not a Delta effect")
        if not authorization.target_id.startswith(f"delta:{table}:"):
            raise LedgerError("Delta target identity is not table/run/stage scoped")
        assert_store_write_authorization(
            authorization,
            effect=authorization.effect,
            target_id=authorization.target_id,
            input_sha256=rows_digest,
            snapshot_sha256=authorization.snapshot_sha256,
        )
        metadata_key = "spark.databricks.delta.commitInfo.userMetadata"
        prior_metadata = self.spark.conf.get(metadata_key, None)
        self.spark.conf.set(metadata_key, authorization.effect_id)
        writer = self.spark.createDataFrame(rows).write.format("delta").mode("append")
        if partition_by:
            writer = writer.partitionBy(*partition_by)
        try:
            writer.save(self._path(table))
        finally:
            if prior_metadata is None:
                self.spark.conf.unset(metadata_key)
            else:
                self.spark.conf.set(metadata_key, prior_metadata)
        return self.version_for_effect(table, authorization.effect_id)

    def version_for_effect(self, table: str, effect_id: str) -> dict:
        """Return the exact Delta commit for this effect, never merely latest."""
        from delta.tables import DeltaTable

        delta = DeltaTable.forPath(self.spark, self._path(table))
        matches = [
            row.asDict(recursive=True)
            for row in delta.history().collect()
            if row.asDict(recursive=True).get("userMetadata") == effect_id
        ]
        if len(matches) != 1:
            raise LedgerError(
                f"Delta effect commit must resolve exactly once: effect={effect_id} matches={len(matches)}"
            )
        row = matches[0]
        return {
            "table": table,
            "version": int(row["version"]),
            "timestamp": str(row["timestamp"]),
            "operation": row["operation"],
            "effect_id": effect_id,
        }

    def latest_version(self, table: str) -> dict:
        from delta.tables import DeltaTable

        delta = DeltaTable.forPath(self.spark, self._path(table))
        row = delta.history(1).collect()[0].asDict(recursive=True)
        return {
            "table": table,
            "version": int(row["version"]),
            "timestamp": str(row["timestamp"]),
            "operation": row["operation"],
        }

    def read_version(self, table: str, version: int):
        return (
            self.spark.read.format("delta")
            .option("versionAsOf", version)
            .load(self._path(table))
        )
